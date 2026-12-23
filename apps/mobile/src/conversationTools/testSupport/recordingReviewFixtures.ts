/** Synthetic recording review runs over the shared tools: a scripted model,
 * transcripts and recap wires for the bound recording. */
import type { EncounterTranscript } from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { extractEncounterCandidates } from '../../agent/encounter/extraction';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { chosen } from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import {
  prepareRecordingReviewTools,
  type RecordingReviewFeature,
} from '../recordingReviewTools';

export const selectedText = 'Synthetic transcript selected revision';
export const transcriptRead =
  conversationToolDeclarations.recordingTranscript.id;
export const scope = {
  sourceKinds: ['personal_record' as const],
  sourceIds: [chosen],
};

export function prepare(
  data: AiFeatureLocalData,
  feature: RecordingReviewFeature = 'recording-candidates',
  sourceId = chosen,
) {
  return prepareRecordingReviewTools({
    feature,
    toolCalling: true,
    data,
    recording: {
      sourceId,
      current: () => true,
      isCurrent: async () => true,
    },
  });
}

/** Every tool the step lists, the bound transcript read first. */
export function listed(
  data: AiFeatureLocalData,
  feature?: RecordingReviewFeature,
) {
  const { tools, declaredResultTools } = prepare(data, feature);
  return [...tools, ...declaredResultTools].map(({ id }) => id);
}

/** On-device execution bound to the selected recording's scope. */
export function execution(operationRunId: string, providerId: string) {
  return {
    operationRunId,
    providerId,
    modelId: 'synthetic',
    recipient: 'on-device' as const,
    remoteProcessing: false,
    allowedScope: scope,
    budget: EVIDENCE_WORKFLOW_BUDGET,
  };
}

/** A scripted model: each reply is chosen from the request it receives. */
export function scripted(
  reply: (
    request: LanguageModelRequest,
    index: number,
  ) => LanguageModelResponse,
) {
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    id: 'synthetic-review',
    kind: 'language-model',
    displayName: 'Synthetic review model',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    async generate(request) {
      requests.push(request);
      return providerSuccess(reply(request, requests.length - 1));
    },
  };
  return { provider, requests };
}

export const call = (name: string, query = 'selected', id = 'call-1') =>
  ({
    text: '',
    toolCalls: [{ id, name, arguments: { query } }],
    finishReason: 'tool_calls',
  }) as const;

export const toolResult = (request: LanguageModelRequest) =>
  JSON.stringify(request.messages.filter(message => message.role === 'tool'));

export function transcript(text = selectedText): EncounterTranscript {
  return {
    sourceId: chosen,
    segments: [
      {
        id: chosen + ':segment:r2',
        transcriptId: chosen + ':segment',
        revision: 2,
        text,
        effectiveAt: '2090-01-02T00:00:00.000Z',
        audioRange: { startMs: 0, endMs: 1000 },
      },
    ],
  };
}

export function candidates(quote: string, segmentId = chosen + ':segment:r2') {
  return {
    text: JSON.stringify({
      type: 'result',
      value: {
        candidates: [
          {
            kind: 'plan',
            text: 'Synthetic plan',
            speaker: 'unknown',
            evidence: [
              {
                segmentId,
                startOffset: 0,
                endOffset: quote.length,
                quote,
              },
            ],
          },
        ],
      },
      citations: [segmentId],
    }),
    toolCalls: [],
    finishReason: 'complete',
  } as const;
}

export function extract(
  data: AiFeatureLocalData,
  provider: LanguageModelProvider,
  input: { transcript?: EncounterTranscript; signal?: AbortSignal } = {},
) {
  const diagnostics: unknown[] = [];
  const result = extractEncounterCandidates({
    transcript: input.transcript ?? transcript(),
    model: {
      provider,
      consent: { authorize: async () => 'authorized' },
      localData: async () => data,
      execution: execution('synthetic-review-run', provider.id),
    },
    isCurrent: async () => true,
    signal: input.signal ?? new AbortController().signal,
    onDiagnostic: value => diagnostics.push(value),
  });
  return { result, diagnostics };
}
