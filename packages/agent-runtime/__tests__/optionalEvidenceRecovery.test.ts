import { providerSuccess, type LanguageModelResponse } from '@orot/model-runtime';
import {
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

type Options = MultiAgentWorkflowOptions<{ summary: string }>;

const callFor = (name: string, id: string) =>
  providerSuccess<LanguageModelResponse>({
    text: '',
    toolCalls: [{ id, name, arguments: { query: 'synthetic' } }],
    finishReason: 'tool_calls' as const,
  });

const validAnswer = providerSuccess<LanguageModelResponse>({
  text: JSON.stringify({
    type: 'result',
    value: { summary: 'Supported answer from personal evidence' },
    citations: [],
  }),
  toolCalls: [],
  finishReason: 'complete' as const,
});

function buildOptions(
  replies: readonly ReturnType<typeof callFor>[],
  tools: readonly EvidenceSearchTool[] = [],
) {
  const base = makeProvider([]).provider;
  let index = 0;
  const generate = jest.fn(async () => replies[index++]!);
  const provider = {
    ...base,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate,
  };
  const defaults = workflowOptions(provider, {} as never);
  const citation = {
    evidenceId: 'ev-1',
    evidenceRevision: 'rev-1',
    sourceKind: 'personal_record' as const,
    sourceId: 'src-1',
    sourceRevision: 'srev-1',
  };
  const options: Options = {
    ...defaults,
    initialEvidence: {
      items: [
        {
          ...citation,
          content: 'Synthetic personal health observation',
          recordedAt: '2026-04-10T09:00:00Z',
        },
      ],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['src-1'],
          returnedCount: 1,
          resultLimit: 1,
          gaps: [],
          truncated: false,
        },
      ],
      conflicts: [],
    },
    execution: {
      ...defaults.execution,
      allowedScope: { sourceKinds: ['personal_record', 'external_medical'] },
    },
    tools,
    task: {
      ...defaults.task,
      isEvidenceIndependentResult: () => true,
      allowOptionalExternalFallback: true,
      allowUnofferedToolRecovery: true,
    },
  };
  return { options, generate };
}

describe('optional evidence and unoffered tool recovery', () => {
  test('recovers once when an unoffered optional tool is requested while valid evidence is already loaded', async () => {
    const { options, generate } = buildOptions([
      callFor('unoffered-optional-tool', 'call-unoffered-1'),
      validAnswer,
    ]);

    const result = await runMultiAgentWorkflow(options);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: 'result',
      value: { summary: 'Supported answer from personal evidence' },
    });
  });

  test('fails closed on a repeated unoffered tool call after the single recovery turn', async () => {
    const { options, generate } = buildOptions([
      callFor('unoffered-optional-tool', 'call-unoffered-1'),
      callFor('unoffered-optional-tool', 'call-unoffered-2'),
    ]);

    const result = await runMultiAgentWorkflow(options);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('invalid_output');
  });

  test('turns a throwing optional external tool into a non-blocking gap when valid personal evidence exists', async () => {
    const externalTool: EvidenceSearchTool = {
      id: 'external-literature-search',
      description: 'Synthetic external lookup',
      sourceKind: 'external_medical',
      execution: 'external_read_only',
      inputSchema: { type: 'object' },
      parseInput: () => ({ query: 'synthetic' }),
      search: jest.fn(async () => {
        throw new Error('Synthetic external outage');
      }),
    };
    const { options, generate } = buildOptions(
      [callFor('external-literature-search', 'call-ext-1'), validAnswer],
      [externalTool],
    );

    const result = await runMultiAgentWorkflow(options);
    expect(externalTool.search).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: 'result',
      value: { summary: 'Supported answer from personal evidence' },
    });
  });
});
