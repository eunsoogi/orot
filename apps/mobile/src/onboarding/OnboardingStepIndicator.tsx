import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/**
 * Shows "current / total" only when this launch shows two or more steps, so an
 * existing user who sees Record Sync alone never reads "3 / 3". VoiceOver
 * reads one phrase such as "3단계 중 1단계" instead of the slash.
 */
export function OnboardingStepIndicator({
  current,
  total,
}: {
  readonly current: number;
  readonly total: number;
}) {
  if (total < 2) return null;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={t('onboarding.stepLabel', { current, total })}
      style={styles.container}
      testID="onboarding-step-indicator"
    >
      <View
        style={styles.segments}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {Array.from({ length: total }, (_, index) => (
          <View
            key={index}
            style={[styles.segment, index < current && styles.reached]}
          />
        ))}
      </View>
      <AppText
        style={styles.count}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {t('onboarding.stepCount', { current, total })}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: appSpacing.sm,
    marginTop: appSpacing.lg,
    marginBottom: appSpacing.xs,
  },
  segments: { flexDirection: 'row', gap: appSpacing.tight },
  segment: {
    width: 24,
    height: 4,
    borderRadius: appRadii.full,
    backgroundColor: appColors.border,
  },
  reached: { backgroundColor: appColors.primary },
  count: {
    ...appTypography.footnoteStrong,
    color: appColors.secondary,
    textAlign: 'center',
  },
});
