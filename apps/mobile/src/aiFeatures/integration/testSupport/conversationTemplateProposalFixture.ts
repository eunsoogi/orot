import { APPLE_PROVIDER_ID, APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { providerSuccess } from '@orot/model-runtime';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type {
  LanguageModelProvider,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import type { SelectedAiResolution } from '../provider';
export const question =
  '지금 병원에 가는데 검사 결과를 물어볼 건데 질문 뽑아줘';
const modelId = 'model';

export function fixture(
  response: LanguageModelResponse,
  allowed = true,
  route: boolean | 'chatgpt' | 'claude' | 'gemini' | 'pcc' | 'apple' = false,
) {
  const local = route === true || route === 'apple';
  const providerId = local
    ? APPLE_PROVIDER_ID
    : route === 'pcc'
      ? APPLE_PCC_PROVIDER_ID
      : route === 'claude'
        ? 'anthropic-api'
        : route === 'gemini'
          ? 'gemini-api'
          : 'chatgpt-plan:test-account:model';
  const generate = jest.fn<
    ReturnType<LanguageModelProvider['generate']>,
    Parameters<LanguageModelProvider['generate']>
  >(async () => providerSuccess(response));
  const provider = {
    kind: 'language-model',
    id: providerId,
    displayName: 'Synthetic selected model',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
      processing: local ? 'on-device' : 'remote',
    },
    generate,
  } satisfies LanguageModelProvider;
  const current = jest.fn(() => true);
  const isDurablyCurrent = jest.fn(async () => true);
  const observer: RagConversationObserver = {
    inputOrigin: 'composer',
    retentionRequestId: 'synthetic',
    templateProposalOwner: {
      providerId,
      modelId,
      current,
      recheck: isDurablyCurrent,
      watch: () => () => {},
    },
    modelTemplateAdmission: { current, today: null },
    onTaskStreamEvent: jest.fn(),
    onProviderReceipt: jest.fn(),
  };
  const controller = new AbortController();
  const signal = controller.signal;
  const authorization = jest.fn<
    ReturnType<ExecutionConsentPort['authorize']>,
    Parameters<ExecutionConsentPort['authorize']>
  >(async () => (allowed ? 'authorized' : 'renewal_required'));
  const input = {
    question,
    signal,
    observer,
    consent: { authorize: authorization },
    select: jest.fn(async (): Promise<SelectedAiResolution> => ({
      status: 'ready',
      selection: { providerId, modelId },
      modelId,
      recipient: 'synthetic-selected-recipient',
      remoteProcessing: !local,
      option: {
        provider,
        modelId,
        displayName: 'Synthetic',
        privacyBoundary: local ? 'on-device' : 'selected-context-remote',
        availability: { status: 'available' },
      },
      provider,
    })),
  };
  return {
    input,
    generate,
    current,
    isDurablyCurrent,
    authorization,
    controller,
  };
}

export function choice(args: Record<string, unknown>): LanguageModelResponse {
  const normalized =
    'urgency' in args ? args : { ...args, urgency: 'not-urgent' };
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(normalized)) {
    if (value !== undefined)
      clean[key] = value as string | number | boolean | null;
  }
  return {
    text: 'This text is never displayed or accepted.',
    toolCalls: [
      {
        id: 'test-call',
        name: 'propose_conversation_template',
        arguments: clean,
      },
    ],
    finishReason: 'tool_calls',
  };
}

/** The proposal can carry review routing metadata without publishing any opening. */
export function spentProposal(intent: string | undefined) {
  return {
    intent,
    spent: true,
    combinedOpening: true,
    openingRecipient: {
      recipient: 'synthetic-selected-recipient',
      remoteProcessing: true,
    },
    unreviewedOpening: undefined,
  };
}
