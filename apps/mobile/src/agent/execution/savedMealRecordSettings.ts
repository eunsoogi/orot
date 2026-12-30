import { isLegacyLocalClassificationOption } from '../../providers/selection/featurePhotoSelectionPolicy';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { canReuseConsent, consentRevision } from './consentRevision';
import { readMealRecordGrant } from './mealRecordGrant';
import {
  isMealRecordSharingOn,
  writeMealRecordSharing,
} from './mealRecordSharing';
import { overseasTransferSelected } from './overseasTransferSelection';
import { savedAccountEpoch } from './savedAccountEpoch';
import {
  productionSettingsConsentReadServices,
  type SettingsConsentReadServices,
} from './SettingsConsentReadServices';

const productionServices = {
  read: productionSettingsConsentReadServices as SettingsConsentReadServices,
  selection: providerSelectionStore as Pick<
    typeof providerSelectionStore,
    'liveWitness' | 'loadStrict'
  >,
  protection: createNativeProtectedDataWitness() as {
    confirmAvailable(): Promise<boolean>;
  } | null,
  overseasSelected: overseasTransferSelected,
};
export type MealRecordSettingsServices = typeof productionServices;

export type SavedMealRecordSettings = {
  readonly isCurrent: () => boolean;
} & (
  | { readonly kind: 'no-transfer' | 'needs-consent' }
  | {
      readonly kind: 'switch';
      readonly on: boolean;
      /** Stores only on or off. */
      readonly write: (on: boolean) => Promise<void>;
    }
);

/**
 * What the meal record switch shows. Only positive protected-data and strict saved-choice
 * reads can prove an on-device model or a missing consent; everything else is unknown.
 * A consent counts here exactly when it counts for sending: it belongs to the saved model,
 * names meal records, and the overseas row is selected.
 */
export async function readSavedMealRecordSettings(
  signal: AbortSignal,
  {
    read,
    selection,
    protection,
    overseasSelected,
  }: MealRecordSettingsServices = productionServices,
): Promise<SavedMealRecordSettings | null> {
  const live = selection.liveWitness();
  const revision = consentRevision();
  const current = () =>
    !signal.aborted &&
    live?.() === true &&
    canReuseConsent() &&
    consentRevision() === revision;
  const unlocked = async () =>
    current() && (await protection?.confirmAvailable()) === true && current();
  if (!(await unlocked())) return null;
  const saved = await selection.loadStrict();
  // The saved choice that has no recipient, so there is no transfer to consent to.
  const noTransfer: boolean =
    !!saved && isLegacyLocalClassificationOption(saved);
  if (noTransfer)
    return (await unlocked())
      ? { kind: 'no-transfer', isCurrent: current }
      : null;
  const grant = saved && (await readMealRecordGrant(read, saved, signal));
  // A missing consent and a missing account are answers; a failed read of either is not.
  if (
    saved &&
    !grant &&
    (!(await settingsConsentAuthority(
      'conversation',
    ).reviewPresentationState()) ||
      (await savedAccountEpoch(saved.providerId)) === undefined)
  )
    return null;
  const overseas = await overseasSelected();
  // Only a usable switch reads its value, so showing the page settles nothing else.
  if (!grant?.permissions.length || !overseas)
    return (await unlocked())
      ? { kind: 'needs-consent', isCurrent: current }
      : null;
  const on = await isMealRecordSharingOn();
  if (!(await unlocked())) return null;
  const isCurrent = () => current() && grant.isCurrent();
  return isCurrent()
    ? {
        kind: 'switch',
        on,
        isCurrent,
        write: next => writeMealRecordSharing(next, isCurrent),
      }
    : null;
}

export const subscribeSavedMealRecordSettings = (
  listener: () => void,
  settled?: () => void,
) => providerSelectionStore.subscribeChanges(listener, settled);
