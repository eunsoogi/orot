import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import type { HealthMetricReadState } from '../../healthkit/healthMetricReadOwner';
import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { useIsFocused } from '@react-navigation/native';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { OverviewHeartEmptyReadings } from './OverviewHeartEmptyReadings';
import { OverviewHeartReadingValue as HeartReadingValue } from './OverviewHeartReadingValue';
import { OverviewMetricStatus } from './OverviewMetricStatus';
import { appColors } from '../../layout/appColors';
import { t } from '../../i18n';
import {
  coalesceOverviewHeartSelection,
  type OverviewMetricChoice,
} from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewMetricStyles as overview } from './overviewMetricStyles';

import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import {
  projectHeartReading,
  projectWorkoutReading,
  resolveMetricReading,
  workoutMetricReadState,
  resolveHeartReading,
  type HeartReading,
  type OrdinaryHeartReading,
  type HeartPanelState,
} from './overviewHeartReading';
import { appSpacing } from '../../layout/appSpacing';
import { useOverviewLoadingDisplay } from './useOverviewLoadingDisplay';

export function groupOverviewCardSelection(
  selection: readonly OverviewMetricChoice[],
) {
  return coalesceOverviewHeartSelection(selection);
}

function HeartPanelRule() {
  return <View style={styles.rule} pointerEvents="none" />;
}

/** Each compact text reading keeps its own metric and original period; no charts or mixed sources. */
export function OverviewHeartPanel({
  width,
  metrics,
  state,
  receiptState = state,
  workout,
  workoutTransient = false,
  workoutPending = false,
  workoutRead,
  sectionError = false,
}: {
  readonly width: number | '100%';
  readonly metrics: Partial<
    Record<OrdinaryHeartReading, OverviewMetricProjection>
  >;
  readonly state: HeartPanelState;
  /** The read state behind the startup receipt. A display-only time-out
   * shown through `state` must not record the workout read as unavailable. */
  readonly receiptState?: HeartPanelState;
  readonly workout?: WorkoutPeriodResult;
  readonly workoutTransient?: boolean;
  readonly workoutPending?: boolean;
  readonly workoutRead?: HealthMetricReadState<
    Extract<WorkoutPeriodResult, { status: 'available' }>,
    () => boolean
  >;
  readonly sectionError?: boolean;
}) {
  const focused = useIsFocused();
  // Refreshing is emitted only for an admitted ordinary snapshot. Its missing
  // rows are settled empty, unlike the rows of an initial or failed read.
  const hasSettled =
    state === 'ready' || state === 'refreshing' || state === 'stale';
  // A read past the shared time-out fails every pending row together, so
  // the panel folds or names it once instead of on each row.
  const shown =
    useOverviewLoadingDisplay(state === 'loading') === 'timed-out'
      ? 'failed'
      : state;
  const ordinary = (metric: OrdinaryHeartReading) =>
    resolveHeartReading(
      shown,
      resolveMetricReading(
        metrics[metric]
          ? { status: 'ready', value: metrics[metric] }
          : { status: hasSettled ? 'empty' : 'reading' },
        value => projectHeartReading(metric, value, hasSettled),
      ),
    );
  const workoutReading = resolveHeartReading(
    shown,
    resolveMetricReading(
      workoutRead ??
        workoutMetricReadState(
          workout,
          workoutPending,
          workoutTransient ? () => false : undefined,
        ),
      value => projectWorkoutReading(value),
    ),
  );
  const readings = {
    heartRate: ordinary('heartRate'),
    restingHeartRate: ordinary('restingHeartRate'),
    walkingHeartRate: ordinary('walkingHeartRate'),
    workoutHeartRate: workoutReading,
  };
  const rows = Object.values(readings);
  // Four settled empty rows collapse to one sentence; any value keeps all rows.
  const allEmpty = rows.every(reading => reading.status === 'empty');
  // A section failure fails every ordinary row. With no reading left to
  // show, one quiet line beside the section's alert replaces repeated failure
  // sentences; a refused workout read shows its cause again once rows return.
  const allFailed = rows.every(
    reading => reading.status === 'failed' || reading.status === 'unavailable',
  );
  const collapsed = allEmpty || allFailed;
  const quietFailure =
    !sectionError && !collapsed && rows.some(row => row.status === 'failed');
  // Only the first pending row names the panel's loading.
  const loadingRow = (Object.keys(readings) as HeartReading[]).find(
    metric => readings[metric].status === 'loading',
  );
  const receiptReading = resolveHeartReading(
    receiptState,
    projectWorkoutReading(workout),
  );
  useStartupOverviewGroupReceipt(
    'workoutHeart',
    receiptReading.status === 'loading'
      ? undefined
      : receiptReading.status === 'failed' ||
          receiptReading.status === 'unavailable'
        ? 'unavailable'
        : receiptReading.status === 'value'
          ? 'ready'
          : 'verified-empty',
  );
  return (
    <View
      style={[
        overview.gridCard,
        styles.panel,
        collapsed && styles.emptyPanel,
        { width },
      ]}
      testID="overview-heart-panel"
    >
      <OverviewWidgetReorderHeader>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={overview.widgetTitle}>
            {t('overview.heartPanel')}
          </Text>
        </View>
      </OverviewWidgetReorderHeader>
      {allFailed ? (
        <OverviewMetricStatus
          metric="heartRate"
          state="error"
          message={t('chart.state.error')}
        />
      ) : allEmpty ? (
        <OverviewHeartEmptyReadings />
      ) : (
        <>
          {quietFailure && (
            <OverviewMetricStatus
              metric="heartRate"
              state="error"
              message={t('chart.state.error')}
            />
          )}
          <HeartReadingValue
            metric="heartRate"
            focused={focused}
            reading={readings.heartRate}
            loadingLabel={loadingRow === 'heartRate'}
          />
          <View testID="overview-heart-subrows" style={styles.subrows}>
            <HeartPanelRule />
            <HeartReadingValue
              metric="restingHeartRate"
              reading={readings.restingHeartRate}
              loadingLabel={loadingRow === 'restingHeartRate'}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="walkingHeartRate"
              reading={readings.walkingHeartRate}
              loadingLabel={loadingRow === 'walkingHeartRate'}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="workoutHeartRate"
              reading={readings.workoutHeartRate}
              focused={focused}
              loadingLabel={loadingRow === 'workoutHeartRate'}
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
  subrows: { width: '100%', gap: appSpacing.sm },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: appColors.border },
});
