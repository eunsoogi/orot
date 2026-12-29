import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { canReuseConsent, consentRevision } from './consentRevision';
import { mealRecordSharingWitness } from './mealRecordSharing';
import { overseasTransferSelected } from './overseasTransferSelection';
import { settingsConsentCredential } from './settingsConsentCredential';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import type { SettingsConsentIdentity } from './settingsConsentGrant';
import {
  sameDailyReportSettings,
  savedReportConsent,
  type DailyReportGrantUses,
  type DailyReportSettings,
} from './dailyReportSavedConsent';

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
  const identity = { ...owner.identity, authorityGeneration: state.generation };
  const readSaved = async () => {
    const consent = savedReportConsent(
      await repository.read('conversation', 'model'),
      identity,
    );
    return (
      consent && {
        ...consent,
        // Meal records go along only while their switch is on as well.
        coversMeals:
          consent.coversMeals && (await mealRecordSharingWitness()) !== null,
      }
    );
  };
  const saved = await readSaved();
  const overseasRowSelected = await overseasTransferSelected();
  if (!isCurrent() || !saved) return null;
  return {
    ...saved,
    overseasRowSelected,
    isCurrent,
    model: owner,
    /** The stored grant can change without a Settings save, so read it again. */
    consentUnchanged: async (uses: DailyReportGrantUses) =>
      consentCurrent() &&
      sameDailyReportSettings(saved, await readSaved(), uses) &&
      consentCurrent(),
  };
}

export interface DailyReportWarmSettingsOwner extends DailyReportSettings {
  readonly isCurrent: () => boolean;
  readonly model: ModelOwner;
  /** Absent when nothing leaves the device. */
  readonly overseasRowSelected?: boolean;
  readonly consentUnchanged?: (uses: DailyReportGrantUses) => Promise<boolean>;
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
  uses: DailyReportGrantUses,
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
  return (await paused.consentUnchanged?.(uses)) === false;
}
