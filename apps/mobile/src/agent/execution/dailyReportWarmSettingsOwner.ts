import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { canReuseConsent, consentRevision } from './consentRevision';
import {
  grantCoversExtendedDailySummary,
  grantCoversLegacyDailySummary,
} from './dailyReportExtendedPermissions';
import { settingsConsentCredential } from './settingsConsentCredential';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import {
  parseSettingsConsentGrant,
  type SettingsConsentIdentity,
} from './settingsConsentGrant';
import {
  isCatalogDomainPermission,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';

type WarmSelection = Pick<
  Extract<SelectedAiResolution, { status: 'ready' }>,
  'provider' | 'modelId' | 'recipient' | 'remoteProcessing'
>;
type ModelOwner = {
  readonly isCurrent: () => boolean;
  readonly identity: Omit<SettingsConsentIdentity, 'authorityGeneration'>;
};

/** The same proof for every model: the saved selection, recipient and credential. */
async function readModelOwner(
  selected: WarmSelection,
  signal: AbortSignal,
): Promise<ModelOwner | null> {
  const providerId = selected.provider.id;
  const selectedCurrent = providerSelectionStore.liveWitness();
  const live = () => !signal.aborted && selectedCurrent?.() === true;
  if (!live()) return null;
  const selection = await providerSelectionStore.load();
  const recipient = settingsConsentRecipient(providerId);
  if (
    !live() ||
    !selection ||
    selection.providerId !== providerId ||
    selection.modelId !== selected.modelId ||
    !recipient ||
    recipient !== selected.recipient
  )
    return null;
  const credential = await settingsConsentCredential(providerId, false);
  if (!credential) return null;
  const isCurrent = () => live() && credential.isCurrent();
  return isCurrent()
    ? {
        isCurrent,
        identity: {
          ...selection,
          recipient,
          credentialEpoch: credential.epoch,
        },
      }
    : null;
}

/** The saved transfer consent, under the shared Daily Summary definition. */
async function readTransferConsent(owner: ModelOwner) {
  const revision = consentRevision();
  const authority = settingsConsentAuthority('conversation');
  const state = await authority.current();
  if (!state) return null;
  const authorityCurrent = authority.witness(state.generation);
  const isCurrent = () =>
    owner.isCurrent() &&
    canReuseConsent() &&
    consentRevision() === revision &&
    authorityCurrent();
  if (!isCurrent()) return null;
  const repository = await settingsConsentRepository();
  const grant = parseSettingsConsentGrant(
    await repository.read('conversation', 'model'),
  );
  const identity = { ...owner.identity, authorityGeneration: state.generation };
  if (
    !isCurrent() ||
    !grant ||
    grant.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    stableJson(grant.identity) !== stableJson(identity) ||
    !grant.permissions.every(permission =>
      isCatalogDomainPermission(
        'conversation',
        'model',
        permission,
        identity.providerId,
      ),
    )
  )
    return null;
  const extended = grantCoversExtendedDailySummary(grant.permissions);
  if (!extended && !grantCoversLegacyDailySummary(grant.permissions))
    return null;
  return {
    isCurrent,
    identity: stableJson([identity, { extended }, grant.catalogVersion]),
  };
}

/** Fixed protected stores, no provider resolution or authorization side effects. */
export async function readDailyReportWarmSettingsOwner(
  selected: WarmSelection,
  signal: AbortSignal,
) {
  try {
    const owner = await readModelOwner(selected, signal);
    if (!owner) return null;
    // Nothing leaves the device, so there is no transfer to consent to.
    if (!selected.remoteProcessing)
      return {
        isCurrent: owner.isCurrent,
        identity: stableJson([owner.identity]),
      };
    return await readTransferConsent(owner);
  } catch {
    return null;
  }
}
