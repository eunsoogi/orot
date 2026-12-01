import {
  directPhotoConsentScope,
  isDirectPhotoPlanPair,
  isExactDirectPhotoPermission,
} from '../agent/execution/directPhotoConsentScope';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../agent/execution/settingsConsentCatalog';
import { parseSettingsConsentGrant } from '../agent/execution/settingsConsentGrant';
import { settingsConsentRecipient } from '../agent/execution/settingsConsentRecipient';
import { readChatGPTConsentCredential } from '../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../storage/settingsConsentRepository';

/** A local review reads only the current saved selection and v4 send receipt.
 * It never refreshes the provider catalog or authorizes inference. */
export async function resolvePhotoRetentionReviewOwner(signal: AbortSignal) {
  const selectedCurrent = providerSelectionStore.liveWitness();
  if (!selectedCurrent || signal.aborted) return null;
  const selected = await providerSelectionStore.load();
  if (
    !selected ||
    !selectedCurrent() ||
    signal.aborted ||
    !isDirectPhotoPlanPair(selected.providerId, selected.modelId)
  )
    return null;

  const authority = settingsConsentAuthority('conversation');
  const credential = await readChatGPTConsentCredential();
  const state = await authority.current();
  const recipient = settingsConsentRecipient(selected.providerId);
  if (!credential || !state || !recipient) return null;
  const authorityCurrent = authority.witness(state.generation);
  const current = () =>
    !signal.aborted &&
    selectedCurrent() &&
    credential.isCurrent() &&
    authorityCurrent();
  if (!current()) return null;
  const identity = {
    providerId: selected.providerId,
    modelId: selected.modelId,
    recipient,
    authorityGeneration: state.generation,
    credentialEpoch: credential.epoch,
  };
  const grant = parseSettingsConsentGrant(
    await (await settingsConsentRepository()).read('conversation', 'model'),
  );
  if (
    !current() ||
    grant?.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    Object.entries(identity).some(
      ([field, value]) =>
        grant.identity[field as keyof typeof identity] !== value,
    ) ||
    !grant.permissions.some(
      permission =>
        permission.policyVersion === directPhotoConsentScope.policyVersion &&
        isExactDirectPhotoPermission(permission),
    )
  )
    return null;

  return {
    identity,
    current,
    subscribe(listener: () => void) {
      const stop = [
        providerSelectionStore.subscribeChanges(listener),
        credential.subscribe(listener),
        authority.subscribe(listener),
      ];
      return () => stop.forEach(unsubscribe => unsubscribe());
    },
  };
}
