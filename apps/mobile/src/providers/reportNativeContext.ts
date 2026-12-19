import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from './apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from './selection/options';
import { APPLE_PCC_MODEL_ID } from './selection/privateCloudCompute';
import type { ProviderSelectionOption } from './selection/types';

/** Only the exact app-resolved Apple option can select SDK context policy.
 * No provider label, capability hint, account text, or substitute transport
 * confers this setting; it doesn't grant inference or access to any record. */
export function reportNativeContext(option: ProviderSelectionOption) {
  if (option.availability.status !== 'available') return;
  const exact = {
    capabilities: option.provider.capabilities,
    providerId: option.provider.id,
    modelId: option.modelId,
  };
  if (
    option.provider === appleFoundationModelsProvider &&
    option.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID &&
    option.privacyBoundary === 'on-device'
  ) {
    const measuredWindow = option.contextWindowTokens;
    return {
      ...exact,
      route: 'on-device',
      ...(option.nativeContextAdmission === true &&
      measuredWindow !== undefined &&
      Number.isSafeInteger(measuredWindow) &&
      measuredWindow > 0
        ? { measuredWindow }
        : {}),
    } as const;
  }
  if (
    option.provider === applePrivateCloudComputeProvider &&
    option.modelId === APPLE_PCC_MODEL_ID &&
    option.privacyBoundary === 'selected-context-remote'
  )
    return { ...exact, route: 'private-cloud-compute' } as const;
}
