import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { useIsFocused } from '@react-navigation/native';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { AppSymbol } from '../../layout/AppSymbol';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';
import { OverviewMetricStatus } from './OverviewMetricStatus';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import {
  coalesceOverviewHeartSelection,
  type OverviewMetricChoice,
} from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewMetricStyles as overview } from './overviewMetricStyles';

import { useOverviewHeartFirstLayout } from './useOverviewHeartFirstLayout';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import {
  projectHeartReading,
  projectWorkoutReading,
  resolveHeartReading,
  title,
  type OrdinaryHeartReading,
  type HeartReading,
  type Reading,
  type HeartPanelState,
} from './overviewHeartReading';
import { appSpacing } from '../../layout/appSpacing';

export function groupOverviewCardSelection(
  selection: readonly OverviewMetricChoice[],
) {
  return coalesceOverviewHeartSelection(selection);
}

function HeartReadingValue({
  metric,
  reading,
  focused = false,
}: {
  readonly metric: HeartReading;
  readonly focused?: boolean;
  readonly reading: Reading;
}) {
  const primary = metric === 'heartRate';
  const workout = metric === 'workoutHeartRate';
  const onTextLayout = useOverviewHeartFirstLayout(
    workout ? 'workout' : 'ordinary',
    focused && (primary || workout),
    reading.status === 'value',
  );
  const amount =
    reading.status === 'value'
      ? reading.amount
      : reading.status === 'failed'
        ? t('overview.metricError')
        : reading.status === 'loading'
          ? t('healthRecords.loading')
          : t('overview.metricEmpty');
  return (
    <View
      testID={`overview-metric-${metric}`}
      style={primary ? styles.featured : styles.subrow}
    >
      <View style={!primary && styles.readingLine}>
        {!primary && (
          <Text style={overview.widgetRowTitle}>{title(metric)}</Text>
        )}
        {reading.status === 'loading' ? (
          <OverviewReadingSkeleton
            metric={metric}
            large={primary}
            label={amount}
          />
        ) : (
          <Text
            onTextLayout={onTextLayout}
            accessibilityRole="status"
            accessibilityLabel={
              reading.status === 'value' ? reading.sourceLabel : undefined
            }
            style={
              reading.status === 'value'
                ? primary
                  ? overview.heartNumber
                  : overview.heartSupportingNumber
                : overview.detail
            }
            testID={
              workout
                ? 'overview-workout-heart-rate-result'
                : primary && reading.status === 'value'
                  ? 'overview-fixture-ordinary-heart-value'
                  : undefined
            }
          >
            {primary && reading.status === 'value' ? (
              <OverviewReadingValue formatted={amount} />
            ) : (
              amount
            )}
          </Text>
        )}
      </View>
    </View>
  );
}

function HeartPanelRule() {
  return <View style={styles.rule} pointerEvents="none" />;
}

/** Each compact text reading keeps its own metric and original period; no charts or mixed sources. */
export function OverviewHeartPanel({
  width,
  metrics,
  state,
  workout,
}: {
  readonly width: number | '100%';
  readonly metrics: Partial<
    Record<OrdinaryHeartReading, OverviewMetricProjection>
  >;
  readonly state: HeartPanelState;
  readonly workout?: WorkoutPeriodResult;
}) {
  const focused = useIsFocused();
  // Refreshing is emitted only for an admitted ordinary snapshot. Its missing
  // rows are settled empty, unlike the rows of an initial or failed read.
  const hasSettled =
    state === 'ready' || state === 'refreshing' || state === 'stale';
  const ordinary = (metric: OrdinaryHeartReading) =>
    resolveHeartReading(
      state,
      projectHeartReading(metric, metrics[metric], hasSettled),
    );
  const workoutReading = resolveHeartReading(
    state,
    projectWorkoutReading(workout),
  );
  const readings = {
    heartRate: ordinary('heartRate'),
    restingHeartRate: ordinary('restingHeartRate'),
    walkingHeartRate: ordinary('walkingHeartRate'),
  };
  // Four settled empty rows collapse to one sentence; any value keeps all rows.
  const allEmpty = [...Object.values(readings), workoutReading].every(
    reading => reading.status === 'empty',
  );
  useStartupOverviewGroupReceipt(
    'workoutHeart',
    workoutReading.status === 'loading'
      ? undefined
      : workoutReading.status === 'failed'
        ? 'unavailable'
        : workoutReading.status === 'value'
          ? 'ready'
          : 'verified-empty',
  );
  return (
    <View
      style={[
        overview.card,
        overview.widgetShell,
        overview.gridCard,
        styles.panel,
        allEmpty && styles.emptyPanel,
        { width },
      ]}
      testID="overview-heart-panel"
    >
      <View style={styles.heading}>
        <AppSymbol name="heart" color={appColors.secondary} />
        <Text accessibilityRole="header" style={overview.widgetTitle}>
          {t('overview.heartPanel')}
        </Text>
      </View>
      {allEmpty ? (
        <OverviewMetricStatus
          metric="heartRate"
          state="settled"
          message={t('overview.heartPanelEmpty')}
        />
      ) : (
        <>
          <HeartReadingValue
            metric="heartRate"
            focused={focused}
            reading={readings.heartRate}
          />
          <View testID="overview-heart-subrows" style={styles.subrows}>
            <HeartPanelRule />
            <HeartReadingValue
              metric="restingHeartRate"
              reading={readings.restingHeartRate}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="walkingHeartRate"
              reading={readings.walkingHeartRate}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="workoutHeartRate"
              reading={workoutReading}
              focused={focused}
            />
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: appSpacing.compact },
  emptyPanel: { gap: appSpacing.md },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  featured: { gap: appSpacing.xs },
  subrow: { gap: appSpacing.xs },
  readingLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: appSpacing.sm,
  },
  subrows: { width: '100%', gap: appSpacing.sm },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: appColors.border },
});
