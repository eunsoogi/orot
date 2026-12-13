import { useState } from 'react';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { DietMenuFindAction } from './DietMenuFindAction';
import type { DietMenuFindState } from './useDietMenuFind';

/** Capability details are only requested as a UI choice inside the add sheet. */
export function MealDetailPhotoMenuAction({
  state,
  disabled,
  onFind,
  onSettings,
}: {
  state: DietMenuFindState;
  disabled: boolean;
  onFind(): void;
  onSettings(): void;
}) {
  const [showOptions, setShowOptions] = useState(false);
  return showOptions ? (
    <DietMenuFindAction
      state={state}
      disabled={disabled}
      onFind={onFind}
      onOpenModelSettings={onSettings}
    />
  ) : (
    <AppButton
      disabled={disabled}
      onPress={() => setShowOptions(true)}
      testID="diet-meal-photo-menu-options"
      title={t('diet.detail.photoMenuOptions')}
      variant="text"
    />
  );
}
