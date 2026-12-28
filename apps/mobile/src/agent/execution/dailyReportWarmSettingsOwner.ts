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
  readonly credentialCurrent: () => boolean;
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
        credentialCurrent: credential.isCurrent,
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
  const consentCurrent = () =>
    canReuseConsent() && consentRevision() === revision && authorityCurrent();
  const isCurrent = () => owner.isCurrent() && consentCurrent();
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
  const saved = stableJson(grant);
  return {
    isCurrent,
    identity: stableJson([identity, { extended }, grant.catalogVersion]),
    model: owner,
    grant: saved,
    coversMeals: grant.permissions.some(
      permission =>
        permission.purpose === 'daily_report' &&
        permission.dataCategories.includes('meal_records'),
    ),
    /** The stored grant can change without a Settings save, so read it again. */
    consentUnchanged: async () =>
      consentCurrent() &&
      stableJson(
        parseSettingsConsentGrant(
          await repository.read('conversation', 'model'),
        ),
      ) === saved &&
      consentCurrent(),
  };
}

export interface DailyReportWarmSettingsOwner {
  readonly isCurrent: () => boolean;
  readonly identity: string;
  readonly model: ModelOwner;
  /** The whole stored grant and its check. Absent when nothing leaves the device. */
  readonly grant?: string;
  /** Whether the grant covers a Daily Summary that used a meal. */
  readonly coversMeals?: boolean;
  readonly consentUnchanged?: () => Promise<boolean>;
}

/** Fixed protected stores, no provider resolution or authorization side effects. */
export async function readDailyReportWarmSettingsOwner(
  selected: WarmSelection,
  signal: AbortSignal,
): Promise<DailyReportWarmSettingsOwner | null> {
  try {
    const owner = await readModelOwner(selected, signal);
    if (!owner) return null;
    // Nothing leaves the device, so there is no transfer to consent to.
    if (!selected.remoteProcessing)
      return {
        isCurrent: owner.isCurrent,
        identity: stableJson([owner.identity]),
        model: owner,
      };
    return await readTransferConsent(owner);
  } catch {
    return null;
  }
}

/** Why a refused resume lost its settings: true when the consent or only the
 * credential identity changed, false when the model or account did. Saving
 * consent also retires the selection witness, so the witnesses alone cannot
 * tell. This reads Settings once, only to choose a text, and grants nothing.
 * It throws when Settings cannot be read. */
export async function dailyReportWarmConsentChanged(
  selected: WarmSelection,
  paused: DailyReportWarmSettingsOwner,
) {
  const { credentialCurrent, identity } = paused.model;
  const selection = await providerSelectionStore.load();
  if (
    selection?.providerId !== identity.providerId ||
    selection.modelId !== identity.modelId ||
    settingsConsentRecipient(selected.provider.id) !== identity.recipient
  )
    return false;
  const credential = await settingsConsentCredential(
    identity.providerId,
    false,
  );
  if (!credential || !credentialCurrent()) return false;
  if (credential.epoch !== identity.credentialEpoch) return true;
  return (await paused.consentUnchanged?.()) === false;
}
