import { t } from '../../i18n';
import type { ChartData, ChartStatus } from '../../ui/charts';
import { isOverviewHeartRate } from './metricSelection';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewBloodPressureChartData } from './overviewBloodPressureChart';

/** Keeps the selected series' day buckets while generic source labels preserve Home's existing privacy. */
export function overviewMetricChartData(
  metric: OverviewMetricProjection,
  status?: ChartStatus,
): ChartData {
  if (metric.bloodPressure)
    return overviewBloodPressureChartData(
      { ...metric, bloodPressure: metric.bloodPressure },
      status,
    );
  const points = metric.days.map(day => {
    const value =
      day.value === null
        ? null
        : isOverviewHeartRate(metric.metric) && metric.unit === 'count/min'
          ? day.value
          : chartValueForDisplay(metric.metric, day.value, metric.unit);
    return {
      x: day.date,
      value,
      ...(value === 0 && day.value !== null && day.value > 0
        ? { readingValue: day.value }
        : {}),
      source: t('overview.metricChartSource'),
      ...(isOverviewHeartRate(metric.metric) && day.range
        ? { range: day.range }
        : {}),
      ...(day.partial ? { partial: true } : {}),
    };
  });
  const recordedDays = points.filter(point => point.value !== null).length;
  const hasPartialCoverage =
    recordedDays < points.length || points.some(point => point.partial);

  return {
    metric: chartMetric(metric.metric),
    ...(isOverviewHeartRate(metric.metric) && metric.unit === 'count/min'
      ? { presentation: 'whole-bpm-overview' as const }
      : metric.metric === 'steps' ||
          metric.metric === 'bodyMass' ||
          metric.metric === 'workouts'
        ? { presentation: 'overview-health-trend' as const }
        : {}),
    coverage: {
      requested: t('overview.metricChartWindow'),
      displayed: t('overview.metricChartCoverage', {
        recorded: recordedDays,
        total: points.length,
      }),
      status:
        status ??
        (recordedDays === 0
          ? 'empty'
          : hasPartialCoverage
            ? 'partial'
            : 'ready'),
    },
    series: [
      {
        id: metric.metric,
        label: t('overview.metricChartDailySeries'),
        unit: metric.unit,
        style: 'primary',
        points,
      },
    ],
  };
}

/** True when the 7-day chart has at least one plotted day. A value older
 * than the chart window must not leave a chart-height blank frame. */
export function hasChartRecords(data: ChartData): boolean {
  return data.series.some(series =>
    series.points.some(point => point.value !== null),
  );
}

/** Match Home's established display precision without mutating the source projection. */
function chartValueForDisplay(
  metric: OverviewMetricProjection['metric'],
  value: number,
  unit: string,
): number {
  if (
    (metric === 'sleep' && unit === 'min') ||
    (metric === 'steps' && unit === 'count')
  ) {
    return Math.round(value);
  }
  if (metric === 'bodyMass' && unit === 'kg') {
    return Math.round(value * 10) / 10;
  }
  return value;
}

/** The renderer shares BPM formatting; the card and point series retain their own metric IDs. */
function chartMetric(
  metric: OverviewMetricProjection['metric'],
): ChartData['metric'] {
  return metric === 'restingHeartRate' || metric === 'walkingHeartRate'
    ? 'heartRate'
    : metric;
}
