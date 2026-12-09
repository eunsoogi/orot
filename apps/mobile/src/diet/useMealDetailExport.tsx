import type { StoredMeal } from '@orot/storage';
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { AppSymbol } from '../layout/AppSymbol';
import type { DietNoticeContent } from './DietNotice';
import { mealExportChoice } from './mealPhotoExport';
import type { MealPhotoFiles } from './mealPhotoNative';
import { mealExportLabel } from './useDietDuoSidebar';
import { useMealPhotoExport } from './useMealPhotoExport';

const anchor = 'diet-meal-export';

/**
 * "내보내기" on 식사 상세 (SPEC 4.3, DESIGN_SPEC 4.3): the meal's usable photos, unavailable
 * without one, while the screen is busy, while "시각 고치기" is open, and while exporting.
 * The screen has one notice slot, so starting an export clears the detail notice
 * (`clearError`) and an edit starting (`busy`) clears the export one.
 */
export function useMealDetailExport({
  stored,
  files,
  busy,
  clearError,
}: {
  stored: StoredMeal | null;
  files: Record<string, MealPhotoFiles> | null;
  busy: boolean;
  clearError: () => void;
}) {
  const [notice, setNotice] = useState<DietNoticeContent | null>(null);
  useEffect(() => {
    if (busy) setNotice(null);
  }, [busy]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const exporter = useMealPhotoExport(setNotice);
  const choice = stored ? mealExportChoice(stored, files) : null;
  const photos = choice?.photoIds.length ?? 0;
  const disabled = photos === 0 || busy || pickerOpen || exporter.busy;
  const onExport = () => {
    if (!choice) return;
    clearError();
    exporter.run([choice], anchor).catch(() => undefined);
  };
  return {
    notice,
    preparing: exporter.preparing,
    onPickerOpenChange: setPickerOpen,
    rail: { photos, disabled, busy: exporter.busy, onExport },
  };
}

export function MealDetailExportButton({
  rail,
}: {
  readonly rail: ReturnType<typeof useMealDetailExport>['rail'];
}) {
  return (
    <AppButton
      accessibilityLabel={mealExportLabel(rail.photos)}
      busy={rail.busy}
      disabled={rail.disabled}
      leadingContent={
        <AppSymbol
          color={appColors.primaryText}
          name="square.and.arrow.up"
          size={18}
        />
      }
      onPress={rail.onExport}
      testID={anchor}
      title={t('diet.export.title')}
      variant="secondary"
    />
  );
}
