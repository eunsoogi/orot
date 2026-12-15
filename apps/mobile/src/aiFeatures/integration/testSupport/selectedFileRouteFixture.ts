import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import type { SelectedAiResolution } from '../provider';

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
export type MutableFileSelection = {
  -readonly [K in keyof ReadySelection]: ReadySelection[K];
};

/** Synthetic Anthropic API document transport reply; never reaches a network. */
export function syntheticFileTransport(text = 'Synthetic file reply.') {
  return jest.fn(async (_request: { body?: string }) => ({
    status: 200,
    json: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
    },
  }));
}

/**
 * A ready selection whose fields tests may mutate to simulate the approved
 * recipient, provider selection, model or availability moving during review.
 */
export function syntheticFileSelection(
  transport = syntheticFileTransport(),
  onKeyRequest?: () => void,
): MutableFileSelection {
  const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: 'claude-sonnet-4-6',
    catalogModel: {
      id: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      directPhoto: true,
    },
    modelDisplayName: 'Claude Sonnet',
    requestKey: async () => {
      onKeyRequest?.();
      return 'sk-ant-synthetic';
    },
    transport,
  });
  return {
    status: 'ready',
    provider,
    modelId: 'claude-sonnet-4-6',
    recipient: descriptor.recipient,
    remoteProcessing: true,
    selection: { providerId: provider.id, modelId: 'claude-sonnet-4-6' },
    option: {
      provider,
      modelId: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    },
  } as unknown as MutableFileSelection;
}

/** The four approved-route fields a confirmation must keep unchanged. */
export const selectedFileRouteChanges = {
  recipient: (selected: MutableFileSelection) => {
    selected.recipient = 'Another recipient';
  },
  selection: (selected: MutableFileSelection) => {
    selected.selection = { ...selected.selection, providerId: 'other' };
  },
  model: (selected: MutableFileSelection) => {
    selected.modelId = 'claude-opus-4-1';
  },
  availability: (selected: MutableFileSelection) => {
    selected.option = {
      ...selected.option,
      availability: { status: 'unavailable', message: 'Synthetic outage.' },
    } as MutableFileSelection['option'];
  },
} as const;
