import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import type { SelectedAiResolution } from './provider';

/** Match the current selected local model without weakening any owner checks. */
export function currentDailyToolWitness(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  current: () => boolean,
) {
  const witness = selected.onDeviceSelectionWitness;
  if (
    selected.remoteProcessing ||
    !isOnDeviceAppDataProvider(selected.provider.id) ||
    !selected.provider.capabilities.toolCalling ||
    selected.option.privacyBoundary !== 'on-device' ||
    selected.option.availability.status !== 'available' ||
    selected.option.provider !== selected.provider ||
    selected.modelId !== APPLE_FOUNDATION_MODEL_SELECTION_ID ||
    selected.option.modelId !== selected.modelId ||
    selected.selection.providerId !== selected.provider.id ||
    selected.selection.modelId !== selected.modelId ||
    !witness?.isCurrent() ||
    !current()
  )
    return;
  return witness;
}
