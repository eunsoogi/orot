import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { t } from '../../i18n';
import {
  formatHeartRateBpm,
  isHeartRateDisplayUnit,
} from '../../i18n/heartRateDisplay';
import { formatOverviewMetricValue } from './metricFormatting';
import type { OverviewMetricProjection } from './metricProjection';

export type OrdinaryHeartReading =
  'heartRate' | 'restingHeartRate' | 'walkingHeartRate';
export type HeartReading = OrdinaryHeartReading | 'workoutHeartRate';
export type HeartPanelState =
  'loading' | 'ready' | 'refreshing' | 'stale' | 'failed';

export function title(metric: HeartReading) {
  switch (metric) {
    case 'heartRate':
      return t('overview.metricHeartRate');
    case 'restingHeartRate':
      return t('healthkit.commonObservations.restingHeartRate');
    case 'walkingHeartRate':
      return t('healthkit.commonObservations.walkingHeartRateAverage');
    case 'workoutHeartRate':
      return t('healthRecords.workoutHeartRate.overviewTitle');
  }
}
export type Reading =
  | { status: 'loading' | 'empty' | 'failed' }
  | { status: 'value'; amount: string; sourceLabel: string };

/** The parent owns each published result. A source that has settled never
 * waits for another source, and a failed sibling cannot erase its reading. */
export function resolveHeartReading(
  state: HeartPanelState,
  source: Reading,
): Reading {
  if (source.status === 'value') return source;
  if (state === 'loading') return { status: 'loading' };
  if (state === 'failed') return { status: 'failed' };
  return source;
}

export function projectHeartReading(
  metric: OrdinaryHeartReading,
  value: OverviewMetricProjection | undefined,
  hasSettled: boolean,
): Reading {
  if (!value) return { status: hasSettled ? 'empty' : 'loading' };
  const amount = formatOverviewMetricValue(
    metric,
    value.latest.value,
    value.unit,
  );
  const range =
    metric === 'heartRate' &&
    value.days.find(day => day.date === value.latest.date)?.range;
  return {
    status: 'value',
    amount,
    sourceLabel: [
      title(metric),
      amount,
      value.latest.date,
      t('chart.source', { source: value.source }),
      ...(range && range.minimum !== range.maximum
        ? [
            t('overview.heartPanelRange', {
              minimum: isHeartRateDisplayUnit(value.unit)
                ? formatHeartRateBpm(range.minimum, false)
                : formatOverviewMetricValue(metric, range.minimum, value.unit),
              maximum: isHeartRateDisplayUnit(value.unit)
                ? formatHeartRateBpm(range.maximum, false)
                : formatOverviewMetricValue(metric, range.maximum, value.unit),
            }),
          ]
        : []),
    ].join(', '),
  };
}

/** Native association receipts keep their provenance; they do not define a
 * separate loading, empty or error presentation for a heart reading. */
export function projectWorkoutReading(
  result: WorkoutPeriodResult | undefined,
): Reading {
  if (result?.status === 'available') {
    const amount = formatOverviewMetricValue(
      'heartRate',
      result.mean,
      'count/min',
    );
    return {
      status: 'value',
      amount,
      sourceLabel: [
        t('healthRecords.workoutHeartRate.associatedSource'),
        amount,
      ].join(', '),
    };
  }
  if (result?.status === 'unavailable') return { status: 'failed' };
  if (result?.status === 'emptyVisible') return { status: 'empty' };
  return { status: 'loading' };
}
