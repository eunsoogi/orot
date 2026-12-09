import { useMemo, type ReactElement } from 'react';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { StartupOverviewFrame } from '../../appEntry/startupOverviewSettlement';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { t } from '../../i18n';
import {
  appendDefaultOverviewArtifacts,
  isOverviewArtifactChoice,
  isOverviewSnapshotMetric,
  type OverviewMetricChoice,
} from './metricSelection';
import { useOverviewMetrics } from './useOverviewMetrics';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
} from './OverviewMetricCard';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { overviewMetricPlaceholderStatus } from './overviewMetricEmptyMessage';
import { OverviewReportGridCard } from './OverviewReportGridCard';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import { OverviewWidgetAmbient } from './OverviewWidgetAmbient';
import { OverviewArtifactRetry } from './OverviewArtifactRetry';
import { OverviewMetricReadAttempt } from './OverviewMetricStatus';
import { useOverviewReread } from './useOverviewReread';
import { useOverviewRetryFocus } from './useOverviewRetryFocus';
import {
  OverviewHeartPanel,
  groupOverviewCardSelection,
} from './OverviewHeartPanel';
/** Shows saved calendar-day metrics; an isolated route owns uncommitted edits. */
export function OverviewMetrics({
  onEdit,
  dailyReportTemplate,
  diseasePossibilityWidget,
  healthSummaryWidget,
}: {
  readonly onEdit?: () => void;
  readonly dailyReportTemplate?: ReactElement;
  readonly diseasePossibilityWidget?: ReactElement;
  readonly healthSummaryWidget?: ReactElement;
}) {
  const data = useOverviewMetrics();
  // One shared re-read for the section alert and the heart panel; repeated
  // taps while it runs start no second read.
  const {
    attempt: readAttempt,
    loadingDisplay,
    reread,
  } = useOverviewReread(data.state, data.retry);
  // The section's button leaves with its alert; focus moves to the heading.
  const retryFocus = useOverviewRetryFocus();
  // A read still open after the shared time-out is a failed read (§4).
  const sectionFailed =
    data.state === 'failed' || loadingDisplay === 'timed-out';
  // Presentation only: a timed-out read shows the heart panel as failed too,
  // so no row keeps loading beside the section alert. The panel's startup
  // receipt follows `data.state` (`receiptState`), so a display-only time-out
  // records no workout heart result while the read is still open.
  const panelState = loadingDisplay === 'timed-out' ? 'failed' : data.state;

  const cards = useMemo(
    () => groupOverviewCardSelection(data.selection),
    [data.selection],
  );
  const reports = {
    possibilities: diseasePossibilityWidget,
    'health-summary': healthSummaryWidget,
  };
  // Reports already have an independent protected owner. A terminal chart
  // failure must not remove the legacy report actions.
  const configured = useMemo(
    () =>
      data.widgets ??
      (data.state === 'loading'
        ? cards
        : appendDefaultOverviewArtifacts(cards)),
    [data.widgets, data.state, cards],
  );
  // Once admitted, configuration owns slot identity and order. A protected
  // provider can withhold its body without hiding the user's enabled card.
  const widgets =
    data.widgets ??
    configured.filter(
      choice => !isOverviewArtifactChoice(choice) || Boolean(reports[choice]),
    );
  const selection = useMemo<StartupOverviewFrame['selection']>(() => {
    if (data.state === 'loading') return { state: 'pending' };
    const expects = new Set<'workoutHeart' | 'healthSummary' | 'possibility'>();
    // The shared heart tile renders the workout subrow when selected.
    if (configured.includes('heartRate')) expects.add('workoutHeart');
    if (configured.includes('health-summary')) expects.add('healthSummary');
    if (configured.includes('possibilities')) expects.add('possibility');
    return {
      state: data.state === 'failed' ? 'unavailable' : 'resolved',
      expects,
    };
  }, [data.state, configured]);
  useStartupOverviewSelectionReceipt(selection);
  useStartupOverviewGroupReceipt(
    'ordinary',
    data.state === 'loading'
      ? undefined
      : data.state === 'failed' || data.state === 'stale'
        ? 'unavailable'
        : data.quantityTruncated ||
            // Too many pressure rows is saved data, not a verified empty window.
            data.bloodPressureEmpty === 'truncated' ||
            data.stepsStatus === 'pending' ||
            Object.keys(data.metrics).length > 0
          ? 'ready'
          : 'verified-empty',
    data.state === 'ready' || data.state === 'refreshing'
      ? data.traceAttempt
      : undefined,
  );
  // The producer enters refreshing only with a settled snapshot. A
  // second read should not hide that snapshot's plotted or empty values.
  const chartStatus = data.state === 'stale' ? 'stale' : undefined;
  const metricCard = (
    metric: Exclude<OverviewMetricChoice, 'workoutHeartRate'>,
    width: number | '100%',
  ) =>
    data.metrics[metric] ? (
      <OverviewMetricCard
        metric={data.metrics[metric]!}
        width={width}
        chartStatus={chartStatus}
      />
    ) : (
      <OverviewMetricStatusCard
        metric={metric}
        width={width}
        {...overviewMetricPlaceholderStatus(metric, data)}
      />
    );
  const canShowComparisons =
    data.state === 'ready' ||
    data.state === 'refreshing' ||
    data.state === 'stale';
  // Displayed chart data stays visible and usable; nothing covers it.
  const cover = (content: ReactElement, width?: number | '100%') => (
    <View style={{ width }}>{content}</View>
  );
  return (
    <View style={styles.sections} testID="overview-health-sections">
      {cover(
        <OverviewCompactChanges
          selected={cards}
          metrics={data.metrics}
          available={canShowComparisons}
          initialPending={data.state === 'loading'}
          failed={data.state === 'failed'}
          attempt={readAttempt}
          traceAttempt={data.traceAttempt}
          stepsDeferred={data.stepsStatus !== undefined}
          stepsPartialEmpty={data.stepsStatus === 'partial-empty'}
        />,
      )}
      {dailyReportTemplate}
      <View style={styles.section} testID="overview-health-overview-section">
        {widgets.length > 0 ? <OverviewWidgetAmbient /> : null}
        <View style={styles.heading} testID="overview-health-overview-heading">
          <Text
            ref={retryFocus.target}
            accessibilityRole="header"
            style={styles.title}
          >
            {t('overview.healthOverview')}
          </Text>
          <Pressable
            accessibilityRole="button"
            testID="overview-metrics-edit"
            style={styles.edit}
            disabled={data.state !== 'ready' || !onEdit}
            accessibilityState={{ disabled: data.state !== 'ready' || !onEdit }}
            onPress={onEdit}
          >
            <Text>{t('overview.metricEdit')}</Text>
          </Pressable>
        </View>
        {sectionFailed ? (
          <>
            {/* The one section alert; metric cards keep announceError off. */}
            <Text accessibilityRole="alert" testID="overview-metric-load-error">
              {t('overview.metricError')}
            </Text>
            <OverviewArtifactRetry
              testID="overview-metric-load"
              onRetry={retryFocus.after(reread)}
            />
          </>
        ) : null}
        {data.state === 'stale' && (
          <Text accessibilityRole="alert">{t('overview.metricStale')}</Text>
        )}
        <OverviewMetricReadAttempt.Provider value={readAttempt}>
          <OverviewMetricTiles
            choices={widgets}
            renderTile={(metric, width) =>
              isOverviewArtifactChoice(metric) ? (
                <OverviewReportGridCard
                  testID={
                    metric === 'possibilities'
                      ? 'overview-disease-widget-slot'
                      : 'overview-summary-widget-slot'
                  }
                  width={width}
                >
                  {reports[metric] ?? (
                    <OverviewArtifactHeading intent={metric} />
                  )}
                </OverviewReportGridCard>
              ) : metric === 'heartRate' ? (
                cover(
                  <OverviewHeartPanel
                    width={width}
                    metrics={data.metrics}
                    state={panelState}
                    receiptState={data.state}
                    workout={data.heart?.workout}
                    workoutRead={data.heart}
                    workoutTransient={
                      data.heart?.recoverWorkoutOnForeground !== undefined
                    }
                    onRetry={reread}
                  />,
                  width,
                )
              ) : isOverviewSnapshotMetric(metric) ? (
                cover(metricCard(metric, width), width)
              ) : null
            }
          />
        </OverviewMetricReadAttempt.Provider>
      </View>
    </View>
  );
}
