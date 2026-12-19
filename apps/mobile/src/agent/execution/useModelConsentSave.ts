import type { ReviewedModelInputs } from './settingsConsentCatalog';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import { useEffect, useRef } from 'react';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import type { SettingsConsentSlot } from '../../storage/settingsConsentStorage';
import { useModelSettingsServices } from './ModelSettingsServices';
import { settingsConsentRecipient } from './settingsConsentRecipient';

/** Route-owned save: hidden/unmounted settings cannot finish a late grant or emit success. */
export function useModelConsentSave(
  slot: SettingsConsentSlot,
  store: ProviderSelectionStore,
) {
  const services = useModelSettingsServices();
  const { saveConsent } = services;
  const mounted = useRef(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, [services, slot, store]);
  return async (
    option: Pick<ProviderSelectionOption, 'modelId' | 'privacyBoundary'> & {
      provider: { readonly id: string };
    },
    search?: SettingsSearchChoices,
    isCurrentDraft: () => boolean = () => true,
    reviewed: ReviewedModelInputs = {},
    ownedLocalChoice?: {
      readonly previous: ProviderSelection | null;
      readonly witness: () => boolean;
    },
  ) => {
    if (!mounted.current || pending.current || !isCurrentDraft())
      throw new Error('Settings save unavailable');
    const controller = new AbortController();
    pending.current = controller;
    const remote = option.privacyBoundary === 'selected-context-remote';
    const recipient = settingsConsentRecipient(option.provider.id);
    let selectionCurrent = ownedLocalChoice?.witness;
    const draftCurrent = () =>
      mounted.current &&
      !controller.signal.aborted &&
      pending.current === controller &&
      isCurrentDraft();
    const current = () => draftCurrent() && (selectionCurrent?.() ?? true);
    try {
      if (remote && !recipient)
        throw new Error('Unknown transmission recipient');
      if (
        ownedLocalChoice &&
        (slot !== 'conversation' ||
          store !== providerSelectionStore ||
          option.privacyBoundary !== 'on-device' ||
          search !== undefined ||
          Object.keys(reviewed).length !== 0)
      )
        throw new Error('Invalid owned local selection');
      // Use the same consent transaction for a real switch, but CAS the
      // reviewed saved pair instead of displacing a newer Settings writer.
      const ownedStore = ownedLocalChoice
        ? {
            load: () => providerSelectionStore.loadStrict(),
            clear: async () => {
              throw new Error('Invalid owned local selection clear');
            },
            async save(selection: ProviderSelection) {
              const owned = await providerSelectionStore.replaceOwned(
                ownedLocalChoice.previous,
                selection,
                ownedLocalChoice.witness,
                draftCurrent,
              );
              if (!owned) throw new Error('Settings save cancelled');
              selectionCurrent = owned;
            },
          }
        : store;
      await saveConsent({
        slot,
        search,
        ...(reviewed.directPhoto ? { reviewedPhotoOption: option } : {}),
        ...(reviewed.analysisPhotos
          ? { reviewedAnalysisPhotoOption: option }
          : {}),
        ...(reviewed.selectedFile
          ? { reviewedSelectedFileOption: option }
          : {}),
        ...(reviewed.mealRecords
          ? {
              reviewedMealRecords: true,
              mealGeneration: reviewed.mealGeneration,
            }
          : {}),
        ...(reviewed.selectedFileGeneration
          ? { selectedFileGeneration: reviewed.selectedFileGeneration }
          : {}),
        store: ownedStore,
        remote,
        recipient: recipient ?? '',
        selection: { providerId: option.provider.id, modelId: option.modelId },
        signal: controller.signal,
        isCurrent: current,
      });
      if (!current()) throw new Error('Settings save cancelled');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };
}
