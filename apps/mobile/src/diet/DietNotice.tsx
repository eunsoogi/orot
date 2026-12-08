import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export interface DietNoticeContent {
  readonly message: string;
  /** Offers "등록한 식사 보기" for a photo that already belongs to this meal. */
  readonly existingMealId?: string;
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
  const { existingMealId } = notice;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.box, tone === 'danger' ? styles.danger : styles.warning]}
      testID="diet-notice"
    >
      <Text accessibilityRole="alert" style={styles.text}>
        {notice.message}
      </Text>
      {existingMealId && onOpenMeal ? (
        <AppButton
          onPress={() => onOpenMeal(existingMealId)}
          size="compact"
          testID="diet-notice-open-existing"
          title={t('diet.openExisting')}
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
  text: {
    color: appColors.text,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
});
