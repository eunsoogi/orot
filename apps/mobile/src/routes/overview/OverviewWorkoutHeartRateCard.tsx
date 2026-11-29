import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import type { WorkoutChoiceReceipt } from './earlyWorkoutChoice';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { formatHeartRateBpm } from '../../i18n/heartRateDisplay';
import { AppText as Text } from '../../layout/AppText';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import { useOverviewWorkoutPeriodHeartRate } from './useOverviewWorkoutPeriodHeartRate';

import { useOverviewHeartFirstLayout } from './useOverviewHeartFirstLayout';
import type { OverviewHeartSourceLifecycle } from './overviewHeartSourceLifecycle';

/** Shows the period mean directly, weighted by actual associated quantities, not workouts. */
export function OverviewWorkoutHeartRateCard({
  width,
  active,
  embedded,
  readSavedSelection = false,
  unverifiedSelection = false,
  selectionEpoch,
  selectionWitness,
  startupWorkoutChoice,
  heartSources,
}: {
  readonly width: number | undefined;
  readonly active: boolean;
  readonly embedded?: boolean;
  readonly readSavedSelection?: boolean;
  readonly unverifiedSelection?: boolean;
  readonly selectionEpoch?: number | null;
  readonly selectionWitness?: string | null;
  readonly startupWorkoutChoice?: WorkoutChoiceReceipt;
  readonly heartSources?: OverviewHeartSourceLifecycle;
}) {
  const state = useOverviewWorkoutPeriodHeartRate(
    active,
    selectionEpoch,
    startupWorkoutChoice,
    selectionWitness,
    readSavedSelection,
    heartSources,
  );
  const onTextLayout = useOverviewHeartFirstLayout(
    'workout',
    active && !!embedded && readSavedSelection,
    state.status === 'available',
  );
  return (
    <View
      style={[
        embedded ? styles.heartMetric : styles.card,
        { width: width ?? '100%' },
      ]}
      testID="overview-metric-workoutHeartRate"
    >
      <View style={embedded && embeddedStyles.readingLine}>
        <Text
          accessibilityRole="header"
          style={embedded ? styles.widgetRowTitle : styles.title}
        >
          {t('healthRecords.workoutHeartRate.overviewTitle')}
        </Text>
        <Text
          style={
            embedded &&
            (state.status === 'available'
              ? styles.heartSupportingNumber
              : styles.detail)
          }
          onTextLayout={onTextLayout}
          accessibilityRole="status"
          accessibilityLabel={
            state.status === 'available'
              ? [
                  t('healthRecords.workoutHeartRate.associatedSource'),
                  formatHeartRateBpm(state.mean),
                ].join(', ')
              : undefined
          }
          testID="overview-workout-heart-rate-result"
        >
          {state.status === 'available'
            ? t('healthRecords.workoutHeartRate.periodAverage', {
                mean: formatHeartRateBpm(state.mean),
              })
            : state.status === 'loading' || unverifiedSelection
              ? t('healthRecords.loading')
              : state.status === 'emptyVisible'
                ? t('healthRecords.workoutHeartRate.periodEmpty')
                : t('healthRecords.workoutHeartRate.periodUnavailable')}
        </Text>
      </View>
    </View>
  );
}

/** The embedded reading renders only the already joined parent snapshot. */
export function OverviewEmbeddedWorkoutReading({
  result,
  loading,
  focused,
}: {
  result?: WorkoutPeriodResult;
  loading: boolean;
  focused: boolean;
}) {
  const onTextLayout = useOverviewHeartFirstLayout(
    'workout',
    focused,
    result?.status === 'available',
  );
  const value =
    result?.status === 'available'
      ? formatHeartRateBpm(result.mean)
      : undefined;
  return (
    <View style={styles.heartMetric} testID="overview-metric-workoutHeartRate">
      <View style={embeddedStyles.readingLine}>
        <Text accessibilityRole="header" style={styles.widgetRowTitle}>
          {t('healthRecords.workoutHeartRate.overviewTitle')}
        </Text>
        {loading ? (
          <OverviewReadingSkeleton
            metric="workoutHeartRate"
            label={t('healthRecords.loading')}
          />
        ) : (
          <Text
            onTextLayout={onTextLayout}
            accessibilityRole="status"
            accessibilityLabel={
              value
                ? [
                    t('healthRecords.workoutHeartRate.associatedSource'),
                    value,
                  ].join(', ')
                : undefined
            }
            style={value ? styles.heartSupportingNumber : styles.detail}
            testID="overview-workout-heart-rate-result"
          >
            {value
              ? t('healthRecords.workoutHeartRate.periodAverage', {
                  mean: value,
                })
              : result?.status === 'emptyVisible'
                ? t('healthRecords.workoutHeartRate.periodEmpty')
                : t('healthRecords.workoutHeartRate.periodUnavailable')}
          </Text>
        )}
      </View>
    </View>
  );
}

const embeddedStyles = StyleSheet.create({
  readingLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 8,
  },
});
