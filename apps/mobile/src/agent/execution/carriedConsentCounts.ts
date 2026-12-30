import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { overseasTransferSelected } from './overseasTransferSelection';
import { savedAccountEpoch } from './savedAccountEpoch';
import { settingsConsentRecipient } from './settingsConsentRecipient';

/** Whether the consent the earlier switch wrote still lets meal records go: it was not
 * replaced or withdrawn, it belongs to the saved model and account, and the overseas row is
 * selected. Undefined, or a rejection, when that cannot be told now. */
export async function carriedConsentCounts(
  generation: string,
): Promise<boolean | undefined> {
  const authority =
    await settingsConsentAuthority('conversation').reviewPresentationState();
  if (!authority?.current()) return undefined;
  if (authority.kind !== 'active' || authority.generation !== generation)
    return false;
  const grant = await (
    await settingsConsentRepository()
  ).read('conversation', 'model');
  if (grant?.identity.authorityGeneration !== generation) return false;
  const { providerId, modelId, recipient, credentialEpoch } = grant.identity;
  const selectionCurrent = providerSelectionStore.liveWitness();
  const saved = await providerSelectionStore.load();
  const overseas = await overseasTransferSelected();
  const epoch = await savedAccountEpoch(providerId);
  if (!authority.current() || !selectionCurrent?.()) return undefined;
  if (
    !overseas ||
    saved?.providerId !== providerId ||
    saved.modelId !== modelId ||
    settingsConsentRecipient(providerId) !== recipient
  )
    return false;
  return epoch === undefined ? undefined : epoch === credentialEpoch;
}
