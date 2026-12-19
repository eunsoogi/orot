import { reportNativeContext } from '../../providers/reportNativeContext';
import { analysisInputOwner } from './analysisInputOwner';
import type { SelectedAiResolution } from './provider';

export function selectedAppleReportContext(
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
) {
  const owner = analysisInputOwner(selected);
  if (!owner.current()) return;
  const { option, provider, modelId, selection, remoteProcessing } =
    owner.selected;
  if (
    option.provider !== provider ||
    selected.option.provider !== selected.provider ||
    selected.provider.id !== provider.id ||
    option.modelId !== modelId ||
    selection.providerId !== provider.id ||
    selection.modelId !== modelId ||
    selected.modelId !== modelId ||
    selected.remoteProcessing !== remoteProcessing ||
    remoteProcessing !== (option.privacyBoundary === 'selected-context-remote')
  )
    return;
  return reportNativeContext(option);
}
