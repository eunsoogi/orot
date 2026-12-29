import { useEffect, useRef, useState } from 'react';
import { overseasTransferSelected } from '../../agent/execution/overseasTransferSelection';
import { useSettingsDisclosure } from '../../agent/execution/useSettingsDisclosure';
import { dietClassificationModelStore } from '../../diet/dietClassificationModel';
import { subscribeMealMenuSelection } from '../../diet/mealMenuClassificationModel';
import { subscribeMealPhotoConsent } from '../../diet/mealMenuRecognitionConsent';
import {
  offerMealPhotoConsent,
  reviewMealPhotosForOption,
  type MealPhotoReview,
  type MealPhotoUse,
} from '../../diet/mealPhotoSettingsConsent';
import { subscribeUnifiedConsentChoices } from '../../storage/unifiedConsentChoices';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { subscribePhotoModelCredentials } from '../photoCredentials';
import type { ProviderSelectionOption } from './types';

async function record(review: MealPhotoReview, current: () => boolean) {
  if (!(await review.grant(current)))
    throw new Error('Meal photo consent was not saved');
}

/** The unified consent of the models that receive meal photos, for their settings. */
export function useMealPhotoConsent({
  use,
  focused,
  blocked,
  onFailed,
}: {
  readonly use: MealPhotoUse;
  readonly focused: boolean;
  /** A new choice is being made or saved, so the saved one is not offered. */
  readonly blocked: boolean;
  readonly onFailed: () => void;
}) {
  const { confirmDisclosure, cancelDisclosure, disclosureSheet } =
    useSettingsDisclosure();
  const [offered, setOffered] = useState<MealPhotoReview | null>(null);
  const visible = useRef(focused);
  visible.current = focused;
  useEffect(() => {
    if (!focused) return cancelDisclosure();
    let latest = 0;
    const check = () => {
      const version = ++latest;
      offerMealPhotoConsent(use).then(
        review => {
          if (version === latest) setOffered(review);
        },
        // An unreadable consent says nothing, so what is shown stays.
        () => undefined,
      );
    };
    check();
    const stops = [
      subscribeMealPhotoConsent(check),
      // The overseas row on the same page also decides whether photos may be sent.
      subscribeUnifiedConsentChoices(check),
      subscribePhotoModelCredentials(check),
      use === 'menu'
        ? subscribeMealMenuSelection(check)
        : dietClassificationModelStore.subscribeChanges(check, check),
    ];
    return () => {
      latest = -1;
      for (const stop of stops) stop();
    };
  }, [cancelDisclosure, focused, use]);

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
    return owner => record(review, owner);
  };

  const accept = async (review: MealPhotoReview) => {
    if (await confirmDisclosure(review.summary))
      await record(review, () => visible.current);
  };
  return {
    confirm,
    consent: (
      <>
        {offered && !blocked ? (
          <AppButton
            onPress={() => {
              accept(offered).catch(onFailed);
            }}
            testID={use + '-photo-consent'}
            title={t('modelSettings.consentMealPhotosAction')}
            variant="secondary"
          />
        ) : null}
        {disclosureSheet}
      </>
    ),
  };
}
