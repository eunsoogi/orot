import { OverviewSleepStageTimeline } from './OverviewSleepStageTimeline';
import { useState } from 'react';
import { View } from 'react-native';
import { ChartPlot } from '../../ui/charts';
import { workoutRecordsChartKind } from '../../ui/charts/workoutRecordsChart';
import { AppText as Text } from '../../layout/AppText';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewReadingSkeleton } from './OverviewReadingSkeleton';
import {
  OverviewBloodPressureReading,
  overviewBloodPressureAccessibilityLabel,
} from './OverviewBloodPressureReading';
import { formatDateTime, t } from '../../i18n';
import type { ChartData, ChartStatus } from '../../ui/charts';
import { isOverviewHeartRate, type OverviewMetric } from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewMetricStyles as styles } from './overviewMetricStyles';
import {
  overviewMetricChartData,
  overviewMetricChartPlaceholderData,
} from './overviewMetricChart';
import {
  formatOverviewMetricValue,
  overviewMetricStatistic,
} from './metricFormatting';

export const overviewMetricTitle = (metric: OverviewMetric) =>
  ({
    sleep: t('overview.metricSleep'),
    heartRate: t('overview.metricHeartRate'),
    restingHeartRate: t('healthkit.commonObservations.restingHeartRate'),
    walkingHeartRate: t('healthkit.commonObservations.walkingHeartRateAverage'),
    bodyMass: t('overview.metricBodyMass'),
    steps: t('overview.metricSteps'),
    workouts: t('healthRecords.category.workouts'),
    bloodPressure: t('overview.metricBloodPressure'),
  })[metric];

type HeartPlacement = 'featured' | 'supporting';

const overviewMetricSymbol = (metric: OverviewMetric) =>
  ({
    sleep: 'moon',
    heartRate: 'heart',
    restingHeartRate: 'heart',
    walkingHeartRate: 'heart',
    bodyMass: 'scalemass',
    steps: 'figure.walk',
    workouts: 'figure.run',
    bloodPressure: 'gauge',
  })[metric];

/** Uses local calendar bars so daily buckets do not become instants on a timezone-aware line axis. */
function MeasuredOverviewMetricChart({
  metric,
  data,
}: {
  readonly metric: OverviewMetric;
  readonly data: ChartData;
}) {
  const [chartWidth, setChartWidth] = useState(0);
  return (
    <View
      style={styles.chart}
      testID={`overview-metric-chart-container-${metric}`}
      onLayout={event => {
        const measuredWidth = event.nativeEvent.layout.width;
        setChartWidth(current =>
          current === measuredWidth ? current : measuredWidth,
        );
      }}
    >
      <ChartPlot
        data={data}
        compact
        hideDetails
        barTooltip
        legendLabelsOnly={metric === 'bloodPressure'}
        height={176}
        lineAxis="day"
        kind={workoutRecordsChartKind(
          metric,
          isOverviewHeartRate(metric) || metric === 'bloodPressure'
            ? 'range'
            : 'line',
        )}
        testID={`overview-metric-chart-${metric}`}
        title={t('overview.metricChartTitle')}
        width={chartWidth}
      />
    </View>
  );
}

/** Groups only the headline summary so chart values, guidance, and controls stay independently accessible. */
export function OverviewMetricCard({
  metric,
  width,
  chartStatus,
  heartPlacement,
}: {
  readonly metric: OverviewMetricProjection;
  readonly width: number | '100%';
  readonly chartStatus?: Extract<ChartStatus, 'loading' | 'stale'>;
  readonly heartPlacement?: HeartPlacement;
}) {
  const chartData = overviewMetricChartData(metric, chartStatus);
  const statistic =
    metric.metric === 'sleep'
      ? t('overview.sleepTimeAsleep')
      : overviewMetricStatistic(metric.metric);

  const latestValue = formatOverviewMetricValue(
    metric.metric,
    metric.sleepEpisode?.asleepMinutes ?? metric.latest.value,
    metric.unit,
  );
  const measuredAt = metric.measuredAt
    ? formatDateTime(new Date(metric.measuredAt))
    : t('overview.measurementUnknown');
  const pressure = metric.bloodPressure;
  const accessibilityLabel =
    pressure && metric.measuredAt
      ? overviewBloodPressureAccessibilityLabel(
          overviewMetricTitle(metric.metric),
          pressure,
          metric.measuredAt,
        )
      : [
          overviewMetricTitle(metric.metric),
          `${metric.latest.date} ${statistic}: ${latestValue}`,
          measuredAt,
        ].join('. ');
  return (
    <View
      style={[
        heartPlacement ? styles.heartMetric : [styles.card, styles.widgetShell],
        styles.gridCard,
        { width },
      ]}
      testID={`overview-metric-${metric.metric}`}
    >
      <View
        style={styles.metricSummary}
        testID={`overview-metric-summary-${metric.metric}`}
        accessibilityLabel={accessibilityLabel}
        accessible
      >
        <OverviewWidgetHeading
          title={overviewMetricTitle(metric.metric)}
          symbol={
            heartPlacement ? undefined : overviewMetricSymbol(metric.metric)
          }
        />
        {pressure && metric.measuredAt ? (
          <OverviewBloodPressureReading
            reading={pressure}
            measuredAt={metric.measuredAt}
          />
        ) : (
          <Text
            style={[
              styles.number,
              heartPlacement === 'featured' && styles.heartNumber,
              heartPlacement === 'supporting' && styles.heartSupportingNumber,
            ]}
          >
            <OverviewReadingValue formatted={latestValue} />
          </Text>
        )}
      </View>
      {metric.metric === 'sleep' ? (
        <OverviewSleepStageTimeline
          cardWidth={width}
          episode={metric.sleepEpisode}
          timeZone={metric.timeZone}
        />
      ) : (
        <MeasuredOverviewMetricChart metric={metric.metric} data={chartData} />
      )}
    </View>
  );
}

/** Keeps the chart frame stable while leaving chart status and empty guidance accessible. */
export function OverviewMetricChartPlaceholder({
  metric,
  width,
  status,
  emptyMessage,
  initialPending,
  heartPlacement,
}: {
  readonly metric: OverviewMetric;
  readonly width: number | '100%';
  readonly status: Extract<
    ChartStatus,
    'loading' | 'stale' | 'error' | 'empty' | 'partial'
  >;
  readonly emptyMessage?: string;
  readonly initialPending?: boolean;
  readonly heartPlacement?: HeartPlacement;
}) {
  return (
    <View
      style={[
        heartPlacement ? styles.heartMetric : [styles.card, styles.widgetShell],
        styles.gridCard,
        { width },
      ]}
      testID={`overview-metric-${metric}`}
    >
      <View
        style={styles.metricSummary}
        testID={`overview-metric-summary-${metric}`}
        accessibilityLabel={overviewMetricTitle(metric)}
        accessible
      >
        <OverviewWidgetHeading
          title={overviewMetricTitle(metric)}
          symbol={heartPlacement ? undefined : overviewMetricSymbol(metric)}
        />
      </View>
      {initialPending ? (
        <OverviewReadingSkeleton
          metric={metric}
          label={t('healthRecords.loading')}
          large
        />
      ) : (
        <Text style={styles.number}>{'\u00a0'}</Text>
      )}
      <MeasuredOverviewMetricChart
        metric={metric}
        data={overviewMetricChartPlaceholderData(metric, status)}
      />
      {emptyMessage && <Text style={styles.detail}>{emptyMessage}</Text>}
    </View>
  );
}
