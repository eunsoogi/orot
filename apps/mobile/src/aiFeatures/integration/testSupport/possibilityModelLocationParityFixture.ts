import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type NativeContextTokenCounter,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  type EvidenceItem,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import type { RagConversationRunOptions } from '../../../ragConversation/service';
import { conversationIntentRequests } from '../conversationIntent';

export type AuthDecision = () => Promise<'authorized' | 'renewal_required'>;
export const okAuth: AuthDecision = async () => 'authorized';

const record: EvidenceItem = {
  evidenceId: 'e1',
  evidenceRevision: 'er1',
  sourceId: 's1',
  sourceRevision: 'sr1',
  sourceKind: 'personal_record',
  locator: { kind: 'local-evidence', token: 'e1' },
  effectiveTime: '2026-12-20T09:00:00Z',
  reviewState: 'unknown',
  content: JSON.stringify({ kind: 'symptom', summary: '합성 두통 증상' }),
};

const counter: NativeContextTokenCounter = {
  requestPieces: req => [
    { kind: 'prompt', text: JSON.stringify(req.messages) },
    ...(req.responseFormat
      ? [{ kind: 'schema' as const, value: req.responseFormat.schema }]
      : []),
  ],
  countPieces: async pieces => pieces.map(() => 64),
};

const groundedBody = {
  type: 'result',
  value: {
    answerKind: 'grounded',
    supportingEvidenceIds: ['e1'],
    answer: {
      observations: '합성 두통 증상 기록이 있어요.',
      explanations: '기록만으로 원인을 단정하기 어려워요.',
      evidence: '저장된 증상 기록을 확인했어요.',
      unknowns: '원인은 확인되지 않았어요.',
      nextSteps: '진료 시 증상 기록을 함께 확인해 보세요.',
    },
  },
  citations: ['e1'],
};

export function makeParityProvider(
  mode: 'on-device' | 'cloud',
  opts: { outcome?: 'grounded' | 'refusal'; withRetire?: boolean } = {},
) {
  const requests: LanguageModelRequest[] = [];
  const provider: NativeContextTokenSource = {
    kind: 'language-model',
    id: mode === 'on-device' ? 'synthetic-local' : 'synthetic-cloud',
    displayName: mode === 'on-device' ? 'Synthetic Local' : 'Synthetic Cloud',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      processing: mode === 'on-device' ? 'on-device' : 'remote',
      contextWindowTokens: 8192,
    },
    contextTokenCounter: counter,
    ...(opts.withRetire !== false && {
      retireToolCallback: async () => 'drained' as const,
    }),
    async generate(request) {
      requests.push(request);
      if (opts.outcome === 'refusal') {
        return providerFailure({
          code: 'safety_refusal',
          message: 'Synthetic safety refusal',
          retryable: false,
        });
      }
      if (request.responseFormat?.name === 'staged_read_selection') {
        const hasRecord = JSON.stringify(request.messages).includes(
          '합성 두통',
        );
        const value = {
          choice: hasRecord ? 'ready_to_finalize' : 'read:local-health-context',
        };
        return providerSuccess({
          text: JSON.stringify(value),
          structuredOutput: value,
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      }
      if (request.toolChoice === 'required') {
        return providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'call-1',
              name: 'local-health-context',
              arguments: { detail: 'summary' },
            },
          ],
          finishReason: 'tool_calls' as const,
        });
      }
      return providerSuccess({
        text: JSON.stringify(groundedBody),
        structuredOutput: groundedBody,
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    },
  };
  return { provider: provider as LanguageModelProvider, requests };
}

export function makeParityTurnOptions(
  provider: LanguageModelProvider,
  remote: boolean,
  authorize: AuthDecision = okAuth,
): RagConversationRunOptions {
  const healthTool: EvidenceSearchTool = {
    id: 'local-health-context',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read synthetic health records',
    inputSchema: { type: 'object', properties: { detail: { type: 'string' } } },
    parseInput: v =>
      v && typeof v === 'object' ? (v as { detail: string }) : {},
    search: async () => ({
      items: [record],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['s1'],
          gaps: [],
          truncated: false,
          returnedCount: 1,
          resultLimit: 6,
        },
      ],
      conflicts: [],
    }),
  };
  return {
    question: conversationIntentRequests.possibilities,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    fixedOverviewPossibility: true,
    previousMessages: [],
    contextWindowTokens: 8192,
    proveCanonicalHealthPromptEvidence: item => item.sourceId === 's1',
    loadCurrentEvidence: async () => ({
      batch: { items: [], coverage: [], conflicts: [] },
      chunks: [],
    }),
    rag: { search: async () => [] },
    workflow: {
      provider,
      tools: [healthTool],
      consent: { authorize },
      revalidateEvidence: async () => true,
      execution: {
        operationRunId: 'synthetic-possibility-parity',
        providerId: provider.id,
        modelId: 'synthetic-8k-model',
        recipient: remote ? 'synthetic-cloud-recipient' : 'on-device',
        remoteProcessing: remote,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: {
          ...DEFAULT_MULTI_AGENT_BUDGET,
          ...analysisWorkflowBudget({
            contextWindowTokens: 8192,
            nativeContextAdmission: true,
          }),
        },
      },
    },
  };
}
