import { appleFoundationModelsProvider, appleRecapProvider } from './apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from './selection/options';
import { selectedTextModelError } from './selection/providerSelection';

/** Only the bound local adapter understands opaque speech references.
 * Other selected models retain their own guided or prompt-based requests. */
export function transcriptRecapPort(
  selected: Parameters<typeof selectedTextModelError>[0],
) {
  const errorCode = selectedTextModelError(selected);
  if (errorCode) return { errorCode };
  const { provider, modelId, remoteProcessing } = selected;
  if (
    provider === appleFoundationModelsProvider &&
    !remoteProcessing &&
    modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID
  )
    return {
      provider: appleRecapProvider(),
      evidenceMode: 'references',
    } as const;
  // An ID-shaped copy cannot borrow the device bridge or send raw transcript IDs instead.
  if (provider.id === appleFoundationModelsProvider.id)
    return { errorCode: 'provider_unavailable' } as const;
  return { provider } as const;
}
