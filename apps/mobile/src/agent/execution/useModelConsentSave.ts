import type { ReviewedModelInputs } from './settingsConsentCatalog';
import type { SettingsSearchChoices } from './settingsSearchGrants';
import { useEffect, useRef } from 'react';
import type {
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
  ) => {
    if (!mounted.current || pending.current || !isCurrentDraft())
      throw new Error('Settings save unavailable');
    const controller = new AbortController();
    pending.current = controller;
    const remote = option.privacyBoundary === 'selected-context-remote';
    const recipient = settingsConsentRecipient(option.provider.id);
    try {
      if (remote && !recipient)
        throw new Error('Unknown transmission recipient');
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
        store,
        remote,
        recipient: recipient ?? '',
        selection: { providerId: option.provider.id, modelId: option.modelId },
        signal: controller.signal,
        isCurrent: () =>
          mounted.current &&
          !controller.signal.aborted &&
          pending.current === controller &&
          isCurrentDraft(),
      });
      if (!mounted.current || controller.signal.aborted || !isCurrentDraft())
        throw new Error('Settings save cancelled');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };
}
