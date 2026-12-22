import { selectedFileTransfer } from '../../agent/execution/selectedFileConsentScope';
import { directFilePort } from '../../providers/directFilePort';
import type { SelectedLocalFile } from './selectedLocalFileEvidence';

/** Whether this file may still go to the model it was sent to. Every request of
 * the turn asks again, so a withdrawn consent also stops the next request. */
export function selectedFileRouteCurrent(file: SelectedLocalFile): boolean {
  const { route, grant, original } = file;
  const transfer = selectedFileTransfer(route.selected);
  if (!route.current() || (transfer === 'original') !== Boolean(original))
    return false;
  // Nothing leaves the device with a local model, so there is nothing to permit.
  return (
    !route.selected.remoteProcessing ||
    (grant?.current() === true && grant.transfer === transfer)
  );
}

/** The consented model for this question. An original is bound to it here and
 * exists in no other provider, message, checkpoint or later question. */
export function selectedFileSelection(file: SelectedLocalFile) {
  const { selected } = file.route;
  if (!selectedFileRouteCurrent(file))
    throw new Error('The selected file recipient changed.');
  if (!file.original) return selected;
  const provider = directFilePort(selected.provider)?.withDocument(
    file.original,
  );
  if (!provider) throw new Error('The selected document is not admissible.');
  return { ...selected, provider };
}
