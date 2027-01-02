import { isLegacyLocalClassificationOption } from '../../providers/selection/featurePhotoSelectionPolicy';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { subscribeUnifiedConsentChoices } from '../../storage/unifiedConsentChoices';
import { readSavedConversationModelOwner } from './savedConversationModelOwner';
import {
  canReuseConsent,
  consentRevision,
  subscribeConsentRevision,
} from './consentRevision';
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

/** A preference can be edited with a counting stored consent even when the
 * selected model's live catalog is unavailable. This is a presentation-only
 * owner; actual analysis and outbound authorization still resolve their model. */
const resolveSavedMealConsentTarget: NonNullable<
  SettingsConsentReadServices['resolveTarget']
> = async (slot, domain, target) => {
  if (
    slot !== 'conversation' ||
    domain !== 'model' ||
    !target.selected ||
    target.selected.providerId !== target.providerId ||
    target.selected.modelId !== target.modelId
  )
    return null;
  const model = await readSavedConversationModelOwner(target, target.signal);
  if (!model) return null;
  const authority =
    await settingsConsentAuthority(slot).reviewPresentationState();
  if (authority?.kind !== 'active') return null;
  const isCurrent = () => model.isCurrent() && authority.current();
  return isCurrent()
    ? {
        slot,
        domain,
        identity: {
          ...model.identity,
          authorityGeneration: authority.generation,
        },
        isCurrent,
      }
    : null;
};

const productionServices = {
  read: {
    ...productionSettingsConsentReadServices,
    resolveTarget: resolveSavedMealConsentTarget,
  } as SettingsConsentReadServices,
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
 * The same stored consent must belong to the saved model, name meal records, and have
 * the overseas row selected. The setting does not prove that a model can run or send.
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
        async write(next) {
          // The overseas choice can change while this control remains mounted.
          if (!(await overseasSelected()) || !isCurrent())
            throw new Error('Meal record sharing changed');
          await writeMealRecordSharing(next, isCurrent);
        },
      }
    : null;
}

export const subscribeSavedMealRecordSettings = (
  listener: () => void,
  settled?: () => void,
) => {
  const stops = [
    providerSelectionStore.subscribeChanges(listener, settled),
    settingsConsentAuthority('conversation').subscribe(listener),
    subscribeUnifiedConsentChoices(listener),
    subscribeConsentRevision(listener),
  ];
  return () => stops.forEach(stop => stop());
};
