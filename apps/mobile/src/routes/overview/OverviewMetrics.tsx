import { Fragment, useState, type ReactElement } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { AppButton } from '../../layout/AppButton';
import { t } from '../../i18n';
import type { ChartStatus } from '../../ui/charts';
import {
  isOverviewSnapshotMetric,
  type OverviewMetricChoice,
} from './metricSelection';
import { useOverviewMetrics } from './useOverviewMetrics';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import {
  OverviewMetricCard,
  OverviewMetricChartPlaceholder,
} from './OverviewMetricCard';
import { resolveOverviewMetricGridLayout } from './overviewMetricLayout';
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
  const { fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const [artifactWidth, setArtifactWidth] = useState(0);
  const artifactCount =
    Number(Boolean(diseasePossibilityWidget)) +
    Number(Boolean(healthSummaryWidget));
  // Report text has its own measured slots; chart count and viewport width do
  // not establish whether two readable, Dynamic Type columns fit.
  const artifactGrid = resolveOverviewMetricGridLayout(
    artifactWidth,
    artifactCount,
    fontScale,
  );
  const cards = groupOverviewCardSelection(data.selection);
  const gridLayout = resolveOverviewMetricGridLayout(
    gridWidth,
    cards.length,
    fontScale,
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
    return data.metrics[metric] ? (
      <OverviewMetricCard
        metric={data.metrics[metric]!}
        width={width}
        chartStatus={chartStatus}
      />
    ) : (
      <OverviewMetricChartPlaceholder
        metric={metric}
        status={placeholderStatus}
        initialPending={data.state === 'loading'}
        width={width}
        emptyMessage={
          data.state === 'ready' || data.state === 'refreshing'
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
  return (
    <View style={styles.sections} testID="overview-health-sections">
      <OverviewCompactChanges
        selected={cards}
        metrics={data.metrics}
        available={canShowComparisons}
        initialPending={data.state === 'loading'}
      />
      {dailyReportTemplate}
      <View style={styles.section} testID="overview-health-overview-section">
        {cards.length > 0 ? <OverviewWidgetAmbient /> : null}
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
          <>
            <Text accessibilityRole="alert">{t('overview.metricError')}</Text>
            <AppButton title={t('appointments.retry')} onPress={data.retry} />
          </>
        ) : null}
        {data.state === 'stale' && (
          <>
            <Text accessibilityRole="alert">{t('overview.metricStale')}</Text>
            <AppButton title={t('appointments.retry')} onPress={data.retry} />
          </>
        )}
        <View
          style={styles.grid}
          testID="overview-metric-grid"
          onLayout={event => {
            const { width } = event.nativeEvent.layout;
            setGridWidth(current => (current === width ? current : width));
          }}
        >
          {cards.map(metric =>
            metric === 'heartRate' ? (
              <OverviewHeartPanel
                key={metric}
                width={gridLayout.cardWidth}
                metrics={data.metrics}
                state={
                  data.state === 'ready' || data.state === 'stale'
                    ? 'ready'
                    : data.state === 'failed'
                      ? 'failed'
                      : 'loading'
                }
                workout={data.heart?.workout}
              />
            ) : isOverviewSnapshotMetric(metric) ? (
              <Fragment key={metric}>
                {metricCard(metric, gridLayout.cardWidth)}
              </Fragment>
            ) : null,
          )}
        </View>
        {artifactCount ? (
          <View
            style={styles.grid}
            testID="overview-health-artifact-grid"
            onLayout={event => setArtifactWidth(event.nativeEvent.layout.width)}
          >
            {diseasePossibilityWidget ? (
              <View
                style={{ width: artifactGrid.cardWidth }}
                testID="overview-disease-widget-slot"
              >
                {diseasePossibilityWidget}
              </View>
            ) : null}
            {healthSummaryWidget ? (
              <View
                style={{ width: artifactGrid.cardWidth }}
                testID="overview-summary-widget-slot"
              >
                {healthSummaryWidget}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
