import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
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
      reportOutputMaximum: 23_456,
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

/** The app's own on-device model, which reads a file as extracted text. */
export const onDeviceFileSelection = {
  status: 'ready',
  provider: appleFoundationModelsProvider,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  recipient: 'on-device',
  remoteProcessing: false,
  selection: {
    providerId: appleFoundationModelsProvider.id,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  },
  option: {
    provider: appleFoundationModelsProvider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    displayName: 'Apple',
    privacyBoundary: 'on-device',
    availability: { status: 'available' },
  },
  onDeviceSelectionWitness: {
    isCurrent: () => true,
    subscribe: () => () => {},
  },
} satisfies ReadySelection;
