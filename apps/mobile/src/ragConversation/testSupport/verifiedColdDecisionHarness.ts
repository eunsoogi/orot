import type {
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { ragConversationTask, type GroundedRagAnswer } from '../task';
import { restoreConversationTask } from '../conversationTaskVersions';
import type { ApiKeyProviderId } from '../../providers/apiKey/apiKeyProviderTypes';
import { orderedAdapter } from './orderedEvidenceAdapters';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';

export const candidate = 'synthetic-private-candidate';
export const validAnswer = '어떤 점이 궁금하신가요?';
const answerEnvelope = (
  answerKind: 'grounded' | 'conversation',
  answer: string,
  citations: unknown,
): LanguageModelResponse => ({
  text: JSON.stringify({
    type: 'result',
    value: { answerKind, answer },
    citations,
  }),
  toolCalls: [],
  finishReason: 'complete',
});
export const modes = [
  'before decision',
  'correction',
  'required evidence',
  'grounded',
  'reversed',
] as const;
type Mode = (typeof modes)[number];

export function verifiedColdDecisionHarness(
  providerId: ApiKeyProviderId,
  mode: Mode,
  part: 'initial' | 'reopened',
  pause: (request: LanguageModelRequest) => void = () => {},
) {
  if (mode === 'grounded' || mode === 'reversed') {
    const f = orderedAdapter(providerId, mode);
    const options: MultiAgentWorkflowOptions<GroundedRagAnswer> = {
      ...f.run,
      // The durable cache canonicalizes evidence range keys. Keep the same
      // exact range ordering in the synthetic execution identity on both runs.
      execution: JSON.parse(stableJson(f.run.execution)),
      task:
        part === 'initial' ? f.run.task : restoreConversationTask(f.run.task)!,
      consent: {
        async authorize({ payload }) {
          pause(payload);
          return 'authorized';
        },
      },
    };
    return {
      options,
      requests: f.requests,
      search: f.search,
      cancelled: f.cancelled,
    };
  }
  const search = jest.fn(async () => ({
    items: [],
    conflicts: [],
    coverage: [
      {
        sourceKind: 'personal_record' as const,
        searchedSourceIds: [],
        returnedCount: 0,
        resultLimit: 1,
        gaps: [],
        truncated: false,
      },
    ],
  }));
  const tool: EvidenceSearchTool = {
    id: 'test-personal-record',
    description: 'Search synthetic records.',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    inputSchema: { type: 'object' },
    parseInput: value =>
      value &&
      typeof value === 'object' &&
      'query' in value &&
      value.query === 'synthetic'
        ? { query: 'synthetic' }
        : undefined,
    search,
  };
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    if (part === 'initial')
      return providerSuccess(
        mode === 'required evidence'
          ? answerEnvelope('grounded', candidate, [])
          : answerEnvelope('grounded', candidate, 'invalid'),
      );
    if (request.toolChoice === 'required')
      return providerSuccess<LanguageModelResponse>({
        text: candidate,
        toolCalls: [
          {
            id: 'one-tool-call',
            name: tool.id,
            arguments: { query: 'synthetic' },
          },
        ],
        finishReason: 'tool_calls',
      });
    return providerSuccess(answerEnvelope('conversation', validAnswer, []));
  });
  const options: MultiAgentWorkflowOptions<GroundedRagAnswer> = {
    request: '이 기록을 어떻게 봐야 하나요?',
    task: ragConversationTask,
    provider: {
      kind: 'language-model',
      id: providerId,
      displayName: 'Synthetic model',
      capabilities: {
        inputTypes: ['text'],
        toolCalling: true,
        streaming: false,
        structuredOutput: false,
      },
      generate,
    },
    execution: {
      operationRunId: 'synthetic-cold-model',
      providerId,
      modelId: 'synthetic',
      recipient: 'synthetic account',
      remoteProcessing: true,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: {
        maxModelCalls: 5,
        maxToolCalls: 1,
        maxResearchCycles: 1,
        maxPayloadBytes: 64 * 1024,
        maxOutputTokens: 512,
        timeoutMs: 15_000,
        maxEvidenceItems: 5,
      },
    },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools: [tool],
    consent: {
      async authorize({ payload }) {
        pause(payload);
        return 'authorized';
      },
    },
    revalidateEvidence: async () => true,
  };
  return { options, requests: generate.mock.calls, search, cancelled: [] };
}
