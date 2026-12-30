import { useEffect } from 'react';
import { useUnifiedConsent } from '../../agent/execution/useUnifiedConsent';
import {
  reviewMealPhotosForOption,
  type MealPhotoUse,
} from '../../diet/mealPhotoSettingsConsent';
import { finishEarlierWithdrawals } from '../../storage/inferenceConsentStorage';
import type { ProviderSelectionOption } from './types';

/** The unified consent of a model that receives meal photos, asked only by its save. */
export function useMealPhotoConsent(use: MealPhotoUse, focused: boolean) {
  const { ask, cancelDisclosure, disclosureSheet } = useUnifiedConsent();
  useEffect(() => {
    if (!focused) cancelDisclosure();
  }, [cancelDisclosure, focused]);

  /**
   * Shows the consent before a choice is saved. Resolves `null` when it was cancelled,
   * otherwise the grant to record once the choice was saved; it throws when it was not.
   */
  const confirm = async (
    option: ProviderSelectionOption,
    isCurrent: () => boolean,
  ): Promise<((current: () => boolean) => Promise<void>) | null> => {
    await finishEarlierWithdrawals();
    const own =
      (await (await reviewMealPhotosForOption(use, option))?.parts()) ?? [];
    const answer = await ask({
      own,
      sends: own.length > 0,
      saving: use,
      confirmed: { providerId: option.provider.id, modelId: option.modelId },
      signal: new AbortController().signal,
      isCurrent,
    });
    return answer && answer.grant;
  };
  return { confirm, disclosureSheet };
}
