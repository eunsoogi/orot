import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from './selection/options';
import { APPLE_PCC_MODEL_ID } from './selection/privateCloudCompute';
import type { ProviderSelectionOption } from './selection/types';

type Selection = {
  readonly provider: ProviderSelectionOption['provider'];
  readonly option: ProviderSelectionOption;
  readonly modelId: string;
  readonly remoteProcessing: boolean;
};

/** Mirror the native sink's existing route filters. The feature independently
 * checks launch opt-in, active selection and the scope of each observation. */
export function supportsSummaryOpeningDiagnostic(selected: Selection) {
  return (
    selected.provider.id === APPLE_PROVIDER_ID &&
    selected.option.privacyBoundary === 'on-device' &&
    !selected.remoteProcessing
  );
}

export function supportsSummaryDiagnostic(selected: Selection) {
  return (
    (supportsSummaryOpeningDiagnostic(selected) &&
      selected.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID) ||
    (selected.provider.id === APPLE_PCC_PROVIDER_ID &&
      selected.modelId === APPLE_PCC_MODEL_ID &&
      selected.option.privacyBoundary === 'selected-context-remote' &&
      selected.remoteProcessing)
  );
}
