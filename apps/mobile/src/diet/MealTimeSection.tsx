import { measuredModalStyle } from '../layout/useRailPreservingModal';
import {
  applyManualMealTime,
  MealTimeInFutureError,
  type MealEntry,
} from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { appLocaleTag, t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { NavigationModal } from '../navigation/NavigationModal';
import { usePhotoViewerRail } from '../layout/usePhotoViewerRail';
import { formatMealTimestamp } from './dietFormat';
import { MealTimeSheetSurface } from './MealTimeSheetSurface';
import { MealDetailPill } from './MealDetailPill';
import {
  canRestoreTime,
  pickedMealTime,
  pickerValueFor,
  restoreTime,
} from './mealEdits';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/**
 * Meal time with its source label (SPEC 5.2-5.3). An imported time asks for a check;
 * a manual change keeps the read time for "원래 시각으로 되돌리기". Future times are refused.
 */
export function MealTimeSection({
  stored,
  disabled,
  onSave,
  onPickerOpenChange,
}: {
  readonly stored: StoredMeal;
  readonly disabled: boolean;
  readonly onSave: (meal: MealEntry) => Promise<boolean>;
  /** Tells the detail while "시각 고치기" is open, so export waits for the final time. */
  readonly onPickerOpenChange?: (open: boolean) => void;
}) {
  const { meal, photos } = stored;
  const mealTime = formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes);
  const presentingRail = usePhotoViewerRail({ top: 0, bottom: 0 });
  const [fullWindow, setFullWindow] = useState(false);
  const [value, setValue] = useState<Date | null>(null);
  const open = value !== null;
  useEffect(() => onPickerOpenChange?.(open), [onPickerOpenChange, open]);
  const [error, setError] = useState<string | null>(null);
  const maximum = pickerValueFor({
    occurredAt: new Date().toISOString(),
    utcOffsetMinutes: meal.utcOffsetMinutes,
  });

  const save = async () => {
    if (!value) return;
    const now = new Date().toISOString();
    try {
      const next = applyManualMealTime(meal, pickedMealTime(value, meal), now);
      if (await onSave(next)) setValue(null);
    } catch (caught) {
      setError(
        caught instanceof MealTimeInFutureError
          ? t('diet.time.future')
          : t('diet.error.saveFailed'),
      );
    }
  };

  return (
    <View style={styles.section} testID="diet-meal-time">
      <Text accessibilityRole="header" style={styles.heading}>
        {t('diet.time.mealTime')}
      </Text>
      <MealDetailPill
        accessibilityLabel={`${t('diet.time.edit')}, ${mealTime}, ${t(`diet.time.source.${meal.timeSource}`)}`}
        disabled={disabled}
        onPress={() => {
          setError(null);
          // Freeze UIKit presentation for this opening. The modal still
          // re-proves its own physical viewport before placing a rail.
          setFullWindow(Boolean(presentingRail));
          setValue(pickerValueFor(meal));
        }}
        testID="diet-meal-time-edit"
        title={mealTime}
        valueTestID={'diet-meal-time-value'}
      />
      <NavigationModal
        onDismiss={() => setValue(null)}
        onRequestClose={() => setValue(null)}
        presentationStyle={measuredModalStyle(fullWindow)}
        supportedOrientations={
          fullWindow
            ? [
                'portrait',
                'portrait-upside-down',
                'landscape-left',
                'landscape-right',
              ]
            : undefined
        }
        visible={value !== null}
      >
        <MealTimeSheetSurface
          saveDisabled={disabled || !value}
          onCancel={() => setValue(null)}
          onSave={() => {
            save().catch(() => undefined);
          }}
        >
          <ScrollView
            contentContainerStyle={styles.sheet}
            testID="diet-meal-time-sheet"
          >
            {meal.timeSource === 'imported' ? (
              <View style={styles.notice} testID="diet-meal-time-imported">
                <Text style={styles.noticeText}>
                  {t('diet.time.importedNotice')}
                </Text>
              </View>
            ) : null}
            {value ? (
              <DateTimePicker
                display="inline"
                locale={appLocaleTag()}
                maximumDate={maximum}
                mode="datetime"
                onChange={(_, selected) => selected && setValue(selected)}
                testID="diet-meal-time-picker"
                value={value}
              />
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            {canRestoreTime(meal) ? (
              <AppButton
                disabled={disabled}
                onPress={() => {
                  onSave(restoreTime(meal, photos, new Date().toISOString()))
                    .then(saved => {
                      if (saved) setValue(null);
                    })
                    .catch(() => undefined);
                }}
                size="compact"
                testID="diet-meal-time-restore"
                title={t('diet.time.restore')}
                variant="text"
              />
            ) : null}
          </ScrollView>
        </MealTimeSheetSurface>
      </NavigationModal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { alignItems: 'flex-start', gap: appSpacing.sm },
  heading: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontWeight: '600',
  },
  notice: {
    backgroundColor: appColors.warningSurface,
    borderRadius: appRadii.md,
    padding: appSpacing.md,
  },
  noticeText: {
    color: appColors.warning,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  sheet: {
    alignSelf: 'center',
    gap: appSpacing.lg,
    maxWidth: 456,
    padding: appSpacing.xl,
    width: '100%',
  },
  error: { color: appColors.danger, fontSize: appFontSizes.callout },
});
