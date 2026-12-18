import {
  formatHeartRateBpm,
  isHeartRateDisplayUnit,
} from '../../i18n/heartRateDisplay';
import { formatHealthDuration } from '../../i18n/healthDuration';
import { formatHealthMeasurement } from '../../i18n/healthMeasurementDisplay';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
  t,
} from '../../i18n';
import { validChartRangePoint } from './chartRangeGeometry';
import type { ChartMetric, ChartPoint, ChartPresentation } from './types';

/** A date bucket is a calendar identity, not a UTC instant to shift by time zone. */
export function formatChartPosition(
  value: string,
  axis: 'time' | 'day',
): string {
  return axis === 'day' ? value : formatDateTime(new Date(value));
}

/** Compact daily ticks fit the plot while selected-point details retain the full date. */
export function formatChartTick(value: string, axis: 'time' | 'day'): string {
  return axis === 'day'
    ? value.slice(5).replace('-', '/')
    : formatChartPosition(value, axis);
}

/** Time ticks stay compact while selected-point details retain complete dates and times. */
export function formatChartTimeTick(value: number): string {
  const instant = new Date(value);
  return `${formatDate(instant, { month: 'numeric', day: 'numeric' })} ${formatTime(instant)}`;
}

/** Durations share overview rounding; other measurements retain their precision. */
export function formatChartValue(
  metric: ChartMetric,
  value: number,
  unit: string,
): string {
  if (metric === 'heartRate' && isHeartRateDisplayUnit(unit))
    return formatHeartRateBpm(value);
  const duration = formatHealthDuration(metric, value, unit);
  if (duration !== undefined) return duration;
  const amount = formatNumber(value, { maximumSignificantDigits: 21 });
  if (metric === 'sleep' && unit === 'min')
    return `${amount}${t('overview.metricUnit.minutes')}`;
  if (metric === 'steps' && unit === 'count')
    return `${amount}${t('overview.metricUnit.steps')}`;
  return unit ? `${amount} ${unit}` : amount;
}

/** Overview already labels workout duration in minutes above the axis. */
export function formatWorkoutChartAxis(value: number): string {
  return formatNumber(value, { maximumFractionDigits: 1 });
}

export function formatRangeAxisValue(
  value: number,
  heartRateBpm: boolean,
  whole = false,
): string {
  if (heartRateBpm) return formatHeartRateBpm(value);
  // Converted kPa readings are stored unrounded; show them as whole mmHg.
  return whole
    ? formatNumber(Math.round(value), { maximumFractionDigits: 0 })
    : formatNumber(value, { maximumFractionDigits: 1 });
}

export function usesWholeBpm(
  metric: ChartMetric,
  unit: string,
  presentation: ChartPresentation | undefined,
): boolean {
  return (
    (presentation === 'whole-bpm-overview' ||
      presentation === 'whole-bpm-derived-records') &&
    metric === 'heartRate' &&
    unit === 'count/min'
  );
}

const selectedMeasurementConcept: Readonly<Record<ChartMetric, string>> = {
  workouts: 'workout_duration',
  sleep: 'sleep',
  heartRate: 'heart_rate',
  bodyMass: 'body_mass',
  steps: 'step_count',
  bloodPressure: 'blood_pressure',
};

/** Format selected values independently of tick spacing and plotted coordinates. */
export function formatChartPointValue(
  metric: ChartMetric,
  point: ChartPoint,
  unit: string,
  presentation?: ChartPresentation,
): string {
  if (point.value === null) return t('chart.missing');
  const value = (n: number) =>
    formatHealthMeasurement(
      selectedMeasurementConcept[metric],
      n,
      unit,
      'chart-reading',
    ) ?? t('chart.missing');
  if (!point.range) {
    const reading =
      point.value === 0 &&
      point.readingValue !== undefined &&
      point.readingValue > 0
        ? point.readingValue
        : point.value;
    return value(reading);
  }
  if (!validChartRangePoint(point)) return t('chart.missing');
  if (
    usesWholeBpm(metric, unit, presentation) &&
    point.range.samples > 1 &&
    point.range.minimum === point.range.maximum
  )
    return value(point.value);
  return point.range.samples === 1
    ? t('chart.singleSample', { value: value(point.value) })
    : t('chart.rangeAndMean', {
        minimum: value(point.range.minimum),
        maximum: value(point.range.maximum),
        mean: value(point.value),
      });
}
