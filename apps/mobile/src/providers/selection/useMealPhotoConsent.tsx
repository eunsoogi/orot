import { useEffect } from 'react';
import { overseasTransferSelected } from '../../agent/execution/overseasTransferSelection';
import { useSettingsDisclosure } from '../../agent/execution/useSettingsDisclosure';
import {
  reviewMealPhotosForOption,
  type MealPhotoUse,
} from '../../diet/mealPhotoSettingsConsent';
import type { ProviderSelectionOption } from './types';

/** The unified consent of a model that receives meal photos, asked only by its save. */
export function useMealPhotoConsent(use: MealPhotoUse, focused: boolean) {
  const { confirmDisclosure, cancelDisclosure, disclosureSheet } =
    useSettingsDisclosure();
  useEffect(() => {
    if (!focused) cancelDisclosure();
  }, [cancelDisclosure, focused]);

  /**
   * Shows the consent before a choice is saved. Resolves `null` when it was cancelled,
   * otherwise the grant to record once the choice was saved; it throws when it was not.
   */
  const confirm = async (
    option: ProviderSelectionOption,
    current: () => boolean,
  ): Promise<((current: () => boolean) => Promise<void>) | null> => {
    const review = await reviewMealPhotosForOption(use, option);
    if (!review) return async () => undefined;
    if (
      !(await review.needed()) &&
      (await overseasTransferSelected().catch(() => false))
    )
      return async () => undefined;
    if (!current() || !(await confirmDisclosure(review.summary)) || !current())
      return null;
    return async owner => {
      if (!(await review.grant(owner)))
        throw new Error('Meal photo consent was not saved');
    };
  };
  return { confirm, disclosureSheet };
}
