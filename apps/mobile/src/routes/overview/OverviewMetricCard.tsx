import { OverviewSleepStageTimeline } from './OverviewSleepStageTimeline';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ChartPlot } from '../../ui/charts';
import { workoutRecordsChartKind } from '../../ui/charts/workoutRecordsChart';
import { AppText as Text } from '../../layout/AppText';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import { OverviewReadingValue } from './OverviewReadingValue';
import {
  OverviewMetricStatus,
  type OverviewMetricStatusState,
} from './OverviewMetricStatus';
import { appSpacing } from '../../layout/appSpacing';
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
  hasChartRecords,
  overviewMetricChartData,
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

function chartMetricUnit(metric: OverviewMetric): string | undefined {
  switch (metric) {
    case 'steps':
      return t('overview.metricUnit.steps');
    case 'bodyMass':
      return 'kg';
    case 'workouts':
      return t('overview.metricUnit.minutes');
    case 'bloodPressure':
      return 'mmHg';
    default:
      return undefined;
  }
}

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
        height={chartMetricUnit(metric) ? 112 : 176}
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
  const cardless = chartMetricUnit(metric.metric) !== undefined;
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
        heartPlacement
          ? styles.heartMetric
          : cardless
            ? styles.metricStack
            : [styles.card, styles.widgetShell],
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
            heartPlacement || cardless
              ? undefined
              : overviewMetricSymbol(metric.metric)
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
      ) : hasChartRecords(chartData) || chartStatus === 'loading' ? (
        <MeasuredOverviewMetricChart metric={metric.metric} data={chartData} />
      ) : (
        // Records 8-14 days old keep the latest value; the 7-day chart is empty.
        <OverviewMetricStatus
          metric={metric.metric}
          state="settled"
          message={t('overview.metricChartWindowEmpty')}
        />
      )}
    </View>
  );
}

/** Empty charts have no plot. Only a settled read can show the missing-reading dash. */
export function OverviewMetricStatusCard({
  metric,
  width,
  state,
  message,
  showMissingReading = false,
}: {
  readonly metric: OverviewMetric;
  readonly width: number | '100%';
  readonly state: OverviewMetricStatusState;
  readonly message: string;
  readonly showMissingReading?: boolean;
}) {
  const unit = chartMetricUnit(metric);
  const missing = unit && state === 'settled' && showMissingReading;
  return (
    <View
      style={[
        unit ? styles.metricStack : [styles.card, styles.widgetShell],
        styles.gridCard,
        local.status,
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
          symbol={unit ? undefined : overviewMetricSymbol(metric)}
        />
        {missing ? (
          <Text
            style={styles.number}
            testID={`overview-metric-missing-${metric}`}
          >
            -
            <OverviewReadingValue formatted={` ${unit}`} />
          </Text>
        ) : null}
      </View>
      <OverviewMetricStatus
        metric={metric}
        title={overviewMetricTitle(metric)}
        state={state}
        message={message}
      />
    </View>
  );
}

const local = StyleSheet.create({ status: { gap: appSpacing.md } });
