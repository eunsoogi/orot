import { applePrivateCloudComputeProvider } from '../apple';
import { APPLE_PCC_MODEL_ID } from './privateCloudCompute';
import { t } from '../../i18n';
import type { ProviderSelectionOption } from './types';

/** Display-only: Private Cloud Compute has no Voice runtime and cannot be
 * selected or saved from Voice settings. */
export function unavailablePrivateCloudComputeVoiceOption(): ProviderSelectionOption {
  return {
    provider: applePrivateCloudComputeProvider,
    modelId: APPLE_PCC_MODEL_ID,
    displayName: 'Apple Intelligence',
    privacyBoundary: 'selected-context-remote',
    availability: {
      status: 'unavailable',
      message: t('provider.pcc.entitlementRequired'),
    },
  };
}
