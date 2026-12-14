import type { ReactNode } from 'react';
import { t } from '../i18n';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';

type Props = {
  readonly children: ReactNode;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly saveDisabled: boolean;
};

export function MealTimeSheetSurface({
  children,
  onCancel,
  onSave,
  saveDisabled,
}: Props) {
  return (
    <ConfirmActionSheetSurface
      cancel={{
        id: 'page:cancel-meal-time',
        label: t('diet.cancel'),
        testID: 'diet-meal-time-cancel',
      }}
      confirm={{
        id: 'page:save-meal-time',
        label: t('diet.time.save'),
        testID: 'diet-meal-time-save',
      }}
      confirmDisabled={saveDisabled}
      dockTestID="diet-meal-time-actions"
      onCancel={onCancel}
      onConfirm={onSave}
      windowTestID="diet-meal-time-window"
    >
      {children}
    </ConfirmActionSheetSurface>
  );
}
