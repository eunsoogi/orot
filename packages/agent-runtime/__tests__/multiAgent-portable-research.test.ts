import { createEuropePmcEvidenceSearchTool, runMultiAgentWorkflow } from '../src';
import { buildResearchRequest } from '../src/multiAgent/requests';
import {
  makeProvider,
  publication,
  reference,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

function setup(
  guided: boolean,
  outputs = scriptedOutputs(),
  decision: 'authorized' | 'denied' = 'authorized',
) {
  const model = makeProvider(outputs);
  const provider = {
    ...model.provider,
    capabilities: { ...model.provider.capabilities, structuredOutput: guided },
  };
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: [publication],
  }));
  const authorize = jest.fn(async () => decision);
  const tool = createEuropePmcEvidenceSearchTool({ service: { search }, consent: { authorize } });
  const base = workflowOptions(provider, tool);
  const budget = {
    ...base.execution.budget,
    contextProfile: 'analysis_8k' as const,
    maxOutputTokens: 1024,
  };
  const options = {
    ...base,
    task: { ...base.task, portableResearchPlanner: true as const },
    execution: { ...base.execution, budget },
  };
  return { ...model, provider, options, tool, search, authorize };
}

test.each([true, false])(
  'opted-in research uses the complete existing portable catalog (guided=%s)',
  async (guided) => {
    const { provider, options, tool, requests, search, authorize } = setup(guided);
    const args = [
      options.request,
      'missing_coverage',
      options.execution.allowedScope,
      [tool],
      options.execution.budget,
    ] as const;
    const portableProvider = {
      ...provider,
      capabilities: { ...provider.capabilities, structuredOutput: false },
    };
    const portableBaseline = await buildResearchRequest(portableProvider, ...args);
    const historical = await buildResearchRequest(provider, ...args);
    const result = await runMultiAgentWorkflow(options);
    expect(result.status).toBe('result');
    if (result.status === 'result') expect(result.citations).toEqual([reference]);
    expect(requests[1]).toEqual(portableBaseline);
    expect(requests[1]?.messages[1]?.content).toContain(JSON.stringify([tool]));
    expect(requests[1]?.responseFormat).toBeUndefined();
    if (guided) expect(historical.responseFormat?.name).toBe('evidence_research_plan');
    else expect(historical).toEqual(portableBaseline);
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
  },
);

test.each(['unknown tool', 'query denied', 'retired'] as const)(
  'portable researcher does not dispatch when %s',
  async (mode) => {
    const outputs = scriptedOutputs();
    if (mode === 'unknown tool')
      outputs[1] = JSON.stringify({
        toolId: 'unknown-tool',
        sourceKind: 'external_medical',
        input: { query: 'Synthetic query' },
      });
    const f = setup(true, outputs, mode === 'query denied' ? 'denied' : 'authorized');
    const controller = new AbortController();
    if (mode === 'retired') {
      const original = f.generate.getMockImplementation();
      let calls = 0;
      f.generate.mockImplementation(async (...args) => {
        const result = await original!(...args);
        if (++calls === 2) controller.abort();
        return result;
      });
    }
    const result = await runMultiAgentWorkflow(f.options, { signal: controller.signal });
    expect(result.status).toBe(
      mode === 'unknown tool'
        ? 'invalid_output'
        : mode === 'query denied'
          ? 'consent_required'
          : 'cancelled',
    );
    expect(f.search).not.toHaveBeenCalled();
    if (mode === 'query denied') expect(f.authorize).toHaveBeenCalledTimes(1);
    else expect(f.authorize).not.toHaveBeenCalled();
  },
);
