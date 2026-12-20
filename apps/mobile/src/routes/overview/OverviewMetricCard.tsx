import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { OverviewSleepStageTimeline } from './OverviewSleepStageTimeline';
import { View } from 'react-native';
import { MeasuredOverviewMetricChart } from './MeasuredOverviewMetricChart';
import { AppText as Text } from '../../layout/AppText';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import { OverviewReadingValue } from './OverviewReadingValue';
import { OverviewMetricStatus } from './OverviewMetricStatus';
import { OverviewEmptyMetricPlot } from './OverviewEmptyMetricPlot';
import {
  chartMetricUnit,
  overviewMetricSymbol,
  overviewMetricTitle,
} from './overviewMetricPresentation';
import {
  OverviewBloodPressureReading,
  overviewBloodPressureAccessibilityLabel,
} from './OverviewBloodPressureReading';
import { formatDateTime, t } from '../../i18n';
import type { ChartStatus } from '../../ui/charts';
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

export { overviewMetricTitle } from './overviewMetricPresentation';
export { OverviewMetricStatusCard } from './OverviewMetricStatusCard';

type HeartPlacement = 'featured' | 'supporting';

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
            : [styles.card, styles.metricWidgetShell],
        styles.gridCard,
        { width },
      ]}
      testID={`overview-metric-${metric.metric}`}
    >
      <OverviewWidgetReorderHeader>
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
            <OverviewBloodPressureReading reading={pressure} />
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
      </OverviewWidgetReorderHeader>
      {metric.metric === 'sleep' ? (
        <OverviewSleepStageTimeline
          cardWidth={width}
          episode={metric.sleepEpisode}
          timeZone={metric.timeZone}
        />
      ) : hasChartRecords(chartData) || chartStatus === 'loading' ? (
        <MeasuredOverviewMetricChart
          metric={metric.metric}
          data={chartData}
          compactDashboard={cardless}
        />
      ) : (
        // Records 8-14 days old keep the latest value; the 7-day chart is empty.
        <OverviewEmptyMetricPlot
          metric={metric.metric}
          dates={metric.days.map(day => day.date)}
        >
          <OverviewMetricStatus
            metric={metric.metric}
            state="settled"
            message={t('overview.metricChartWindowEmpty')}
          />
        </OverviewEmptyMetricPlot>
      )}
    </View>
  );
}
