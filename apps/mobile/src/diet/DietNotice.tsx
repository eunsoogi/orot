import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppButtonProgress } from '../layout/AppButtonProgress';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export interface DietNoticeContent {
  readonly message: string;
  /** Offers "등록한 식사 보기" for a photo that already belongs to this meal. */
  readonly existingMealId?: string;
  /** Overrides the screen's tone, such as a failed export (DESIGN_SPEC 6.2). */
  readonly tone?: 'warning' | 'danger';
  /** Offers "다시 시도", such as after stamped copies for an export could not be made. */
  readonly onRetry?: () => void;
}

/** An inline notice after adding photos; it stays until the next add or a dismissal. */
export function DietNotice({
  notice,
  onOpenMeal,
  tone = 'warning',
}: {
  readonly notice: DietNoticeContent;
  readonly onOpenMeal?: (mealId: string) => void;
  readonly tone?: 'warning' | 'danger';
}) {
  const { existingMealId, onRetry } = notice;
  const shownTone = notice.tone ?? tone;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        styles.box,
        shownTone === 'danger' ? styles.danger : styles.warning,
      ]}
      testID="diet-notice"
    >
      <Text accessibilityRole="alert" style={styles.text}>
        {notice.message}
      </Text>
      {existingMealId && onOpenMeal ? (
        <AppButton
          accessibilityRole="link"
          onPress={() => onOpenMeal(existingMealId)}
          size="compact"
          testID="diet-notice-open-existing"
          title={t('diet.openExisting')}
          variant="secondary"
        />
      ) : null}
      {onRetry ? (
        <AppButton
          onPress={onRetry}
          size="compact"
          testID="diet-notice-retry"
          title={t('diet.retry')}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: appRadii.control,
    gap: appSpacing.sm,
    padding: appSpacing.cozy,
  },
  warning: { backgroundColor: appColors.warningSurface },
  danger: { backgroundColor: appColors.dangerSurface },
  progress: {
    alignItems: 'center',
    backgroundColor: appColors.surface,
    flexDirection: 'row',
  },
  grow: { flexShrink: 1 },
  text: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
});

/** "내보낼 사진을 준비하고 있어요." once preparing an export takes over a second. */
export function DietExportProgress() {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.box, styles.progress]}
      testID="diet-export-preparing"
    >
      <AppButtonProgress color={appColors.secondary} />
      <Text accessibilityRole="alert" style={[styles.text, styles.grow]}>
        {t('diet.export.preparing')}
      </Text>
    </View>
  );
}
