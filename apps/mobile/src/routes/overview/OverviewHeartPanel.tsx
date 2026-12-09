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
import {
  useOverviewFoldFocus,
  useOverviewWorkoutRetry,
} from './useOverviewWorkoutRetry';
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
  workoutRead = workout,
  workoutTransient = false,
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
  /** The read behind `workout`; a refused result is a shared constant. */
  readonly workoutRead?: unknown;
  /** The workout read was refused only because the bridge was busy. */
  readonly workoutTransient?: boolean;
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
  // A read past the shared time-out fails every pending row together, so
  // the panel folds or names it once instead of on each row.
  const shown =
    useOverviewLoadingDisplay(state === 'loading', attempt) === 'timed-out'
      ? 'failed'
      : state;
  const ordinary = (metric: OrdinaryHeartReading) =>
    resolveHeartReading(
      shown,
      projectHeartReading(metric, metrics[metric], hasSettled),
    );
  const retried = useOverviewWorkoutRetry(
    workoutRead,
    state === 'loading' || state === 'refreshing',
  );
  const workoutReading = resolveHeartReading(
    shown,
    retried.pending
      ? { status: 'loading' }
      : projectWorkoutReading(workout, workoutTransient),
  );
  const readings = {
    heartRate: ordinary('heartRate'),
    restingHeartRate: ordinary('restingHeartRate'),
    walkingHeartRate: ordinary('walkingHeartRate'),
    workoutHeartRate: workoutReading,
  };
  // A workout row failing after the section settled is the panel's to
  // re-read. An ignored tap starts no read; a started one keeps focus on
  // the row title while the pressed button goes away.
  const workoutRetry =
    hasSettled && onRetry
      ? retryFocus.after(() => {
          const started = onRetry() !== false;
          if (started) {
            setAttempt(value => value + 1);
            retried.started();
          }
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
  const collapsed = allEmpty || allFailed;
  useOverviewFoldFocus(retried, collapsed);
  // A failed row the panel does not offer to re-read shows a mark; one quiet
  // line names the failure. A row alert already names its own.
  const quietFailure =
    !collapsed &&
    (Object.keys(readings) as HeartReading[]).some(
      metric =>
        readings[metric].status === 'failed' &&
        !(metric === 'workoutHeartRate' && workoutRetry),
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
        collapsed && styles.emptyPanel,
        { width },
      ]}
      testID="overview-heart-panel"
    >
      <View style={styles.heading}>
        <AppSymbol name="heart" color={appColors.secondary} />
        <Text
          ref={retried.panelTitle}
          accessibilityRole="header"
          style={overview.widgetTitle}
        >
          {t('overview.heartPanel')}
        </Text>
      </View>
      {collapsed ? (
        <OverviewMetricStatus
          metric="heartRate"
          state={allFailed ? 'error' : 'settled'}
          message={t(
            allFailed ? 'chart.state.error' : 'overview.heartPanelEmpty',
          )}
        />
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
