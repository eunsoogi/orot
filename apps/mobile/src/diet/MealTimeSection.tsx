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
import { formatMealTimestamp } from './dietFormat';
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
        {t('diet.detail.time')}
      </Text>
      <Text style={styles.value} testID="diet-meal-time-value">
        {formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes)}
      </Text>
      <Text style={styles.source} testID="diet-meal-time-source">
        {t(`diet.time.source.${meal.timeSource}`)}
      </Text>
      {meal.timeSource === 'imported' ? (
        <View style={styles.notice} testID="diet-meal-time-imported">
          <Text style={styles.noticeText}>{t('diet.time.importedNotice')}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        <AppButton
          disabled={disabled}
          onPress={() => {
            setError(null);
            setValue(pickerValueFor(meal));
          }}
          size="compact"
          testID="diet-meal-time-edit"
          title={t('diet.time.edit')}
          variant="secondary"
        />
        {canRestoreTime(meal) ? (
          <AppButton
            disabled={disabled}
            onPress={() =>
              onSave(restoreTime(meal, photos, new Date().toISOString())).catch(
                () => undefined,
              )
            }
            size="compact"
            testID="diet-meal-time-restore"
            title={t('diet.time.restore')}
            variant="text"
          />
        ) : null}
      </View>
      <NavigationModal
        onDismiss={() => setValue(null)}
        onRequestClose={() => setValue(null)}
        presentationStyle="pageSheet"
        visible={value !== null}
      >
        {/* The inline picker is tall: scroll so the buttons stay reachable on small screens or large text. */}
        <ScrollView
          contentContainerStyle={styles.sheet}
          style={styles.sheetScroll}
          testID="diet-meal-time-sheet"
        >
          <Text accessibilityRole="header" style={styles.sheetTitle}>
            {t('diet.time.edit')}
          </Text>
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
          <View style={styles.actions}>
            <AppButton
              onPress={() => setValue(null)}
              size="compact"
              testID="diet-meal-time-cancel"
              title={t('diet.cancel')}
              variant="cancel"
            />
            <AppButton
              disabled={disabled}
              onPress={() => save().catch(() => undefined)}
              size="compact"
              testID="diet-meal-time-save"
              title={t('diet.time.save')}
            />
          </View>
        </ScrollView>
      </NavigationModal>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.tight },
  heading: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  value: {
    color: appColors.text,
    fontSize: appFontSizes.headline,
    fontVariant: ['tabular-nums'],
  },
  source: { color: appColors.secondary, fontSize: appFontSizes.subhead },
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  sheetScroll: { backgroundColor: appColors.background, flex: 1 },
  sheet: {
    flexGrow: 1,
    gap: appSpacing.lg,
    padding: appSpacing.xl,
  },
  sheetTitle: {
    color: appColors.text,
    fontSize: appFontSizes.title2,
    fontWeight: '700',
  },
  error: { color: appColors.danger, fontSize: appFontSizes.callout },
});
