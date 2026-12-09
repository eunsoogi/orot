import { useState } from 'react';
import { useStartupOverviewGroupReceipt } from '../../appEntry/StartupOverviewViewReceipts';
import { useIsFocused } from '@react-navigation/native';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { AppSymbol } from '../../layout/AppSymbol';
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
  resolveHeartReading,
  type HeartReading,
  type OrdinaryHeartReading,
  type HeartPanelState,
} from './overviewHeartReading';
import { appSpacing } from '../../layout/appSpacing';
import { useOverviewRetryFocus } from './useOverviewRetryFocus';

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
  onRetry,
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
  /** Reads the section again; the shared re-read action. It returns `false`
   * when it ignored the tap because a re-read is already running. */
  readonly onRetry?: () => boolean | void;
}) {
  const focused = useIsFocused();
  const [attempt, setAttempt] = useState(0);
  const retryFocus = useOverviewRetryFocus();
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
    workoutHeartRate: workoutReading,
  };
  // Ordinary rows wait only for the section read, which reports its own
  // failure. A workout row still open after the section settled is the
  // panel's read: it announces its time-out and offers the re-read.
  // An ignored tap starts no read, so the row must not show one; a started
  // read keeps focus on the row title while the pressed button goes away.
  const workoutRetry =
    hasSettled && onRetry
      ? retryFocus.after(() => {
          const started = onRetry() !== false;
          if (started) setAttempt(value => value + 1);
          return started;
        })
      : undefined;
  const rows = Object.values(readings);
  // Four settled empty rows collapse to one sentence; any value keeps all rows.
  const allEmpty = rows.every(reading => reading.status === 'empty');
  // A section failure fails every ordinary row. With no reading left to
  // show, one quiet line beside the section's alert replaces repeated failure
  // sentences; a refused workout read shows its cause again once rows return.
  const allFailed = rows.every(
    reading => reading.status === 'failed' || reading.status === 'unavailable',
  );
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
        overview.card,
        overview.widgetShell,
        overview.gridCard,
        styles.panel,
        (allEmpty || allFailed) && styles.emptyPanel,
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
      {allEmpty || allFailed ? (
        <OverviewMetricStatus
          metric="heartRate"
          state={allFailed ? 'error' : 'settled'}
          message={t(
            allFailed ? 'chart.state.error' : 'overview.heartPanelEmpty',
          )}
        />
      ) : (
        <>
          <HeartReadingValue
            metric="heartRate"
            focused={focused}
            reading={readings.heartRate}
            attempt={attempt}
            loadingLabel={loadingRow === 'heartRate'}
          />
          <View testID="overview-heart-subrows" style={styles.subrows}>
            <HeartPanelRule />
            <HeartReadingValue
              metric="restingHeartRate"
              reading={readings.restingHeartRate}
              attempt={attempt}
              loadingLabel={loadingRow === 'restingHeartRate'}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="walkingHeartRate"
              reading={readings.walkingHeartRate}
              attempt={attempt}
              loadingLabel={loadingRow === 'walkingHeartRate'}
            />
            <HeartPanelRule />
            <HeartReadingValue
              metric="workoutHeartRate"
              reading={readings.workoutHeartRate}
              focused={focused}
              attempt={attempt}
              loadingLabel={loadingRow === 'workoutHeartRate'}
              titleRef={retryFocus.target}
              onRetry={workoutRetry}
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
