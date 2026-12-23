import { providerSuccess } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import {
  hypothesis,
  workflowOptions,
} from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

const window = (from: number) => ({
  fromInclusive: new Date(from).toISOString(),
  toExclusive: new Date(from + 86_400_000).toISOString(),
  timeZone: 'UTC',
});
const emptyDay = (read: number) =>
  window(Date.UTC(2025, 0, 1) + read * 86_400_000);

async function withPeriodTool(
  check: (
    tool: EvidenceSearchTool,
    registry: LocalEvidenceReferenceRegistry,
  ) => Promise<void>,
) {
  const fixture = await visitHealthFixture();
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    await check(createHealthContextTool(fixture.read, registry), registry);
  } finally {
    fixture.close();
  }
}

test('the period reader states when another period adds nothing', () =>
  withPeriodTool(async tool => {
    const search = async (
      value: ReturnType<typeof window>,
      operationRunId = 'synthetic-run',
    ) => {
      const batch = await tool.search({
        operationRunId,
        operationKey: 'tool-1',
        input: { window: value, topics: ['measurements'] },
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 8,
        maxPayloadBytes: 64 * 1024,
        signal: new AbortController().signal,
      });
      if ('status' in batch) throw new Error('Unexpected consent request.');
      expect(batch.items).toHaveLength(1);
      return batch.coverage.map(row => row.noNewFindings);
    };
    expect(await search(emptyDay(1))).toEqual([undefined]);
    expect(await search(emptyDay(2))).toEqual([true]);
    expect(await search(periodWindow)).toEqual([undefined]);
    expect(await search(periodWindow)).toEqual([true]);
    // Another run starts without the findings of this one.
    expect(await search(periodWindow, 'another-run')).toEqual([undefined]);
  }));

test('the Disease possibility review stops reading after another empty period each time', () =>
  withPeriodTool(async (tool, registry) => {
    const options = workflowOptions();
    let evidenceId = '';
    const search = jest.fn(
      async (request: Parameters<typeof tool.search>[0]) => {
        const batch = await tool.search(request);
        if (!('status' in batch)) evidenceId = batch.items[0]!.evidenceId;
        return batch;
      },
    );
    let calls = 0;
    const result = await runDiseaseHypothesisAnalysis(
      {
        ...options,
        initialEvidence: { items: [], coverage: [], conflicts: [] },
        execution: {
          ...options.execution,
          remoteProcessing: false,
          allowedScope: { sourceKinds: ['personal_record'] },
          budget: analysisWorkflowBudget({}),
        },
        provider: {
          ...options.provider,
          capabilities: { ...options.provider.capabilities, toolCalling: true },
          // This model would ask 100 times. Only the shared progress rule ends it.
          generate: async request =>
            ++calls < 100 && request.tools?.length
              ? providerSuccess({
                  text: '',
                  toolCalls: [
                    {
                      id: `period-${calls}`,
                      name: tool.id,
                      arguments: {
                        window: emptyDay(calls),
                        topics: ['measurements'],
                      },
                    },
                  ],
                  finishReason: 'tool_calls',
                })
              : providerSuccess({
                  text: JSON.stringify({
                    type: 'result',
                    value: {
                      hypotheses: [
                        hypothesis({ supportingEvidence: [evidenceId] }),
                      ],
                    },
                    citations: [evidenceId],
                  }),
                  toolCalls: [],
                  finishReason: 'complete',
                }),
        },
        tools: [{ ...tool, search }],
        revalidateEvidence: (references, signal) =>
          registry.revalidateEvidence(references, signal),
      },
      undefined,
      undefined,
      item => registry.resolve(item),
    );
    expect(result).toMatchObject({
      status: 'workflow',
      result: { status: 'result' },
    });
    expect(search).toHaveBeenCalledTimes(2);
    expect(calls).toBe(3);
  }));
