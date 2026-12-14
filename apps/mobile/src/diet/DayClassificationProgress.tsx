import { View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { ClassificationProgressRing } from '../medicalAppointments/ClassificationProgress';

/** Progress ring and cancellation guidance shown while day-photo batches are classified. */
export function DayClassificationProgress({
  count,
  total,
}: {
  readonly count: number;
  readonly total: number;
}) {
  return (
    <>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('diet.day.running')}
        accessibilityValue={{ min: 0, max: total, now: count }}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <ClassificationProgressRing
            classified={count}
            total={total}
            size={160}
            saving={false}
          />
        </View>
      </View>
      <Text accessibilityLiveRegion="polite">
        {t('diet.day.progress', { count, total })}
      </Text>
      <Text>{t('diet.day.cancelHint')}</Text>
    </>
  );
}
