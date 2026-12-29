import type { HealthMetricReadState } from '../../healthkit/healthMetricReadOwner';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { t } from '../../i18n';
import { isHeartRateDisplayUnit } from '../../i18n/heartRateDisplay';
import { formatHealthHeartRateReading } from '../../i18n/healthMeasurementDisplay';
import { formatOverviewMetricValue } from './metricFormatting';
import type { OverviewMetricProjection } from './metricProjection';
import type { OverviewWorkoutAnswer } from './overviewWorkoutAnswer';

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
/** `unavailable` is the workout read the device refused or cannot run; it
 * names its cause and offers no re-read, unlike a `failed` read. */
export type Reading =
  | { status: 'loading' | 'empty' | 'failed' | 'unavailable' }
  | { status: 'value'; amount: string; sourceLabel: string };

/** The parent owns each published result. A source that has settled never
 * waits for another source, and a failed sibling cannot erase its reading. */
export function resolveHeartReading(
  state: HeartPanelState,
  source: Reading,
): Reading {
  if (source.status !== 'loading') return source;
  return state === 'failed' ? { status: 'failed' } : source;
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
                ? formatHealthHeartRateReading(range.minimum, false)
                : formatOverviewMetricValue(metric, range.minimum, value.unit),
              maximum: isHeartRateDisplayUnit(value.unit)
                ? formatHealthHeartRateReading(range.maximum)
                : formatOverviewMetricValue(metric, range.maximum, value.unit),
            }),
          ]
        : []),
    ].join(', '),
  };
}

/** What the row draws of a live result, or of its stored answer. */
export type ShownWorkout = Pick<
  Extract<WorkoutPeriodResult, { status: 'available' }>,
  'status' | 'mean'
>;
export type WorkoutReadState = HealthMetricReadState<
  ShownWorkout,
  () => boolean
>;

/** Native association receipts keep their provenance; only a refused or
 * unsupported read (`unavailable`) keeps its own cause in the row. A busy
 * bridge (`transient`) is a failed read the user can try again. */
export function projectWorkoutReading(
  result: WorkoutPeriodResult | ShownWorkout | undefined,
  transient = false,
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
  if (result?.status === 'unavailable')
    return { status: transient ? 'failed' : 'unavailable' };
  if (result?.status === 'emptyVisible') return { status: 'empty' };
  return { status: 'loading' };
}

/** An adapter keeps source-specific data, but publishes the shared row phase. */
export function workoutMetricReadState(
  result: WorkoutPeriodResult | undefined,
  pending = false,
  retry?: () => boolean,
): WorkoutReadState {
  if (result?.status === 'available')
    return { status: pending ? 'refreshing' : 'ready', value: result };
  if (pending || !result) return { status: 'reading' };
  return result.status === 'emptyVisible'
    ? { status: 'empty' }
    : { status: 'unavailable', retry };
}

/** A stored answer stays until a read answers: an open or failed read neither
 * hides it nor offers a retry for a row that shows its value. */
export function storedWorkoutReadState(
  answer: OverviewWorkoutAnswer | undefined,
  live: WorkoutReadState,
): WorkoutReadState {
  if (!answer || (live.status !== 'reading' && live.status !== 'unavailable'))
    return live;
  return answer.bpm === null
    ? { status: 'empty' }
    : { status: 'ready', value: { status: 'available', mean: answer.bpm } };
}

export function resolveMetricReading<T>(
  source: HealthMetricReadState<T>,
  value: (data: T) => Reading,
): Reading {
  switch (source.status) {
    case 'ready':
    case 'refreshing':
    case 'refresh-failed':
      return value(source.value);
    case 'empty':
      return { status: 'empty' };
    case 'reading':
      return { status: 'loading' };
    case 'unavailable':
      return { status: source.retry ? 'failed' : 'unavailable' };
  }
}
