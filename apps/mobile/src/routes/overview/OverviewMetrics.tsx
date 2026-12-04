import { useMemo, type ReactElement } from 'react';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { StartupOverviewFrame } from '../../appEntry/startupOverviewSettlement';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { t } from '../../i18n';
import type { ChartStatus } from '../../ui/charts';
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
  OverviewMetricChartPlaceholder,
} from './OverviewMetricCard';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { OverviewReportGridCard } from './OverviewReportGridCard';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import { OverviewWidgetAmbient } from './OverviewWidgetAmbient';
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
            data.stepsStatus === 'pending' ||
            Object.keys(data.metrics).length > 0
          ? 'ready'
          : 'verified-empty',
    data.state === 'ready' || data.state === 'refreshing'
      ? data.traceAttempt
      : undefined,
  );
  const placeholderStatus: Extract<
    ChartStatus,
    'loading' | 'stale' | 'error' | 'empty'
  > =
    data.state === 'loading'
      ? 'loading'
      : data.state === 'failed'
        ? 'error'
        : data.state === 'stale'
          ? 'stale'
          : 'empty';
  // The producer enters refreshing only with a settled snapshot. A
  // second read should not hide that snapshot's plotted or empty values.
  const chartStatus = data.state === 'stale' ? 'stale' : undefined;
  const metricCard = (
    metric: Exclude<OverviewMetricChoice, 'workoutHeartRate'>,
    width: number | '100%',
  ) => {
    const steps = metric === 'steps' ? data.stepsStatus : undefined;
    const metricStatus =
      steps === 'pending'
        ? 'loading'
        : steps === 'unavailable'
          ? 'error'
          : steps === 'partial-empty'
            ? 'partial'
            : placeholderStatus;
    return data.metrics[metric] ? (
      <OverviewMetricCard
        metric={data.metrics[metric]!}
        width={width}
        chartStatus={chartStatus}
      />
    ) : (
      <OverviewMetricChartPlaceholder
        metric={metric}
        status={metricStatus}
        initialPending={metricStatus === 'loading'}
        width={width}
        emptyMessage={
          metricStatus === 'partial'
            ? t('chart.state.partial')
            : metricStatus === 'empty' &&
                (data.state === 'ready' || data.state === 'refreshing')
              ? metric !== 'sleep' && data.quantityTruncated
                ? t('overview.metricTruncated')
                : t('overview.metricWindowEmpty')
              : undefined
        }
      />
    );
  };
  const canShowComparisons =
    data.state === 'ready' ||
    data.state === 'refreshing' ||
    data.state === 'stale';
  // While physical foreground proof is unresolved, retain geometry but
  // do not expose the previous chart data or its accessibility actions.
  const cover = (content: ReactElement, width?: number | '100%') => (
    <View
      importantForAccessibility={
        data.chartCovered ? 'no-hide-descendants' : 'auto'
      }
      accessibilityElementsHidden={data.chartCovered}
      pointerEvents={data.chartCovered ? 'none' : 'auto'}
      style={[{ width }, data.chartCovered && styles.coveredChart]}
    >
      {content}
    </View>
  );
  return (
    <View style={styles.sections} testID="overview-health-sections">
      {cover(
        <OverviewCompactChanges
          selected={cards}
          metrics={data.metrics}
          available={canShowComparisons}
          initialPending={data.state === 'loading'}
          traceAttempt={data.traceAttempt}
          stepsDeferred={data.stepsStatus !== undefined}
        />,
      )}
      {dailyReportTemplate}
      <View style={styles.section} testID="overview-health-overview-section">
        {widgets.length > 0 ? <OverviewWidgetAmbient /> : null}
        <View style={styles.heading} testID="overview-health-overview-heading">
          <Text accessibilityRole="header" style={styles.title}>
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
        {data.state === 'failed' ? (
          <Text accessibilityRole="alert" testID="overview-metric-load-error">
            {t('overview.metricError')}
          </Text>
        ) : null}
        {data.state === 'stale' && (
          <Text accessibilityRole="alert">{t('overview.metricStale')}</Text>
        )}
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
                {reports[metric] ?? <OverviewArtifactHeading intent={metric} />}
              </OverviewReportGridCard>
            ) : metric === 'heartRate' ? (
              cover(
                <OverviewHeartPanel
                  width={width}
                  metrics={data.metrics}
                  state={data.state}
                  workout={data.heart?.workout}
                />,
                width,
              )
            ) : isOverviewSnapshotMetric(metric) ? (
              cover(metricCard(metric, width), width)
            ) : null
          }
        />
      </View>
    </View>
  );
}
