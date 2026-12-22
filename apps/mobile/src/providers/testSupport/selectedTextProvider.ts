import type { LanguageModelProvider } from '@orot/model-runtime';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';

/** What the app reports for the on-device model: its SDK counts a request
 * itself, so the app's own size estimate refuses nothing. */
export const onDeviceContextWindow = {
  contextWindowTokens: 8192,
  nativeContextAdmission: true,
} as const;

/** A test resolver must give every consumer the same selected instance and model. */
export function selectedTextProvider(
  provider: LanguageModelProvider,
  remoteProcessing = false,
  modelId = 'synthetic',
  recipient = 'synthetic recipient',
): Extract<SelectedAiResolution, { status: 'ready' }> {
  return {
    status: 'ready',
    provider,
    modelId,
    recipient,
    remoteProcessing,
    selection: { providerId: provider.id, modelId },
    option: {
      provider,
      modelId,
      displayName: provider.displayName,
      privacyBoundary: remoteProcessing
        ? 'selected-context-remote'
        : 'on-device',
      availability: { status: 'available' },
      ...(remoteProcessing ? {} : onDeviceContextWindow),
    },
  };
}
