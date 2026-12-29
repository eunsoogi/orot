import { useEffect } from 'react';
import {
  useUnifiedConsent,
  type SettingsStore,
} from '../../agent/execution/useUnifiedConsent';
import {
  reviewMealPhotosForOption,
  type MealPhotoUse,
} from '../../diet/mealPhotoSettingsConsent';
import type { ProviderSelectionOption } from './types';

/** The unified consent of a model that receives meal photos, asked only by its save. */
export function useMealPhotoConsent(use: MealPhotoUse, focused: boolean) {
  const { ask, cancelDisclosure, disclosureSheet } = useUnifiedConsent();
  useEffect(() => {
    if (!focused) cancelDisclosure();
  }, [cancelDisclosure, focused]);

  /**
   * Shows the consent before a choice is saved. Resolves `null` when it was cancelled,
   * otherwise what stores the choice with the consents; it throws when one was not.
   */
  const confirm = async (
    option: ProviderSelectionOption,
    isCurrent: () => boolean,
  ): Promise<SettingsStore | null> => {
    const own =
      (await (await reviewMealPhotosForOption(use, option))?.parts()) ?? [];
    const choice = { providerId: option.provider.id, modelId: option.modelId };
    const answer = await ask({
      own,
      sends: own.length > 0,
      saving: use,
      choice,
      confirmed: choice,
      signal: new AbortController().signal,
      isCurrent,
    });
    return answer && answer.store;
  };
  return { confirm, disclosureSheet };
}
