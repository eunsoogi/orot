import type { EvidenceReference } from '@orot/agent-runtime';
import { compareTimestamps, TimestampSchema } from '@orot/domain';
import { dateKey, dayStart, shiftDate } from './calendarDate';
import {
  HEALTH_PATTERN_METRICS,
  healthPatternPlanFor,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import type { HealthContextWindow } from './types';
import { validateHealthContextWindow } from './window';

/** Names the existing source contract, not an alternate repository or permission. */
export const HEALTH_PATTERN_PROJECTION = {
  'asleep-duration': 'overnight_sleep_episode',
  'deep-sleep-duration': 'overnight_sleep_episode',
  'rem-sleep-duration': 'overnight_sleep_episode',
  'bedtime-clock': 'overnight_sleep_episode',
  'wake-clock': 'overnight_sleep_episode',
  steps: 'protected_health_context_quantity_days',
  'workout-active-minutes': 'canonical_workout_session_days',
  'workout-elapsed-minutes': 'canonical_workout_session_days',
  'workout-sessions': 'canonical_workout_session_days',
  'workout-start-clock': 'canonical_workout_session_days',
  'workout-end-clock': 'canonical_workout_session_days',
  'first-recorded-meal-clock': 'saved_meal_timestamp_days',
  'last-recorded-meal-clock': 'saved_meal_timestamp_days',
  'resting-heart-rate': 'typed_heart_rate_period',
  'walking-heart-rate': 'typed_heart_rate_period',
  'workout-heart-rate': 'approved_workout_heart_rate_period',
  'body-mass': 'protected_health_context_quantity_days',
  'systolic-pressure': 'protected_health_context_quantity_days',
  'diastolic-pressure': 'protected_health_context_quantity_days',
} as const satisfies Record<HealthPatternMetric, string>;

type Scope = Readonly<{ window: HealthContextWindow }>;
type Observation = Readonly<{
  /** Canonical civil-day member span, or a complete admitted overnight episode. */
  from: string;
  through: string;
  sourceKey: string;
  count: number;
  value?: number;
  references: readonly EvidenceReference[];
}>;
export type HealthPatternSeries = Readonly<{
  /** The same immutable session-owned capture object must bind both series. */
  scope: Scope;
  metric: HealthPatternMetric;
  projection: (typeof HEALTH_PATTERN_PROJECTION)[HealthPatternMetric];
  sourceKey: string;
  unit: (typeof HEALTH_PATTERN_METRICS)[HealthPatternMetric]['unit'];
  observations: readonly Observation[];
}>;

type Point = {
  date: string;
  lastAt: string;
  firstAt: string;
  value: number;
  references: readonly EvidenceReference[];
};
export type HealthPatternPair = Readonly<{
  exposureDate: string;
  outcomeDate: string;
  exposure: number;
  outcome: number;
  exposureReferences: readonly EvidenceReference[];
  outcomeReferences: readonly EvidenceReference[];
}>;

const validTime = (value: string) => TimestampSchema.safeParse(value).success;

function point(
  row: Observation,
  metric: HealthPatternMetric,
  window: HealthContextWindow,
  dateFormat: Intl.DateTimeFormat,
  clockFormat: Intl.DateTimeFormat,
): Point | undefined {
  if (
    !validTime(row.from) ||
    !validTime(row.through) ||
    compareTimestamps(row.from, row.through) > 0 ||
    compareTimestamps(row.from, window.fromInclusive) < 0 ||
    compareTimestamps(row.through, window.toExclusive) >= 0 ||
    !Number.isSafeInteger(row.count) ||
    row.count <= 0 ||
    !row.references.length ||
    row.references.some(
      ref =>
        ref.sourceKind !== 'personal_record' ||
        !ref.sourceRevision ||
        !ref.evidenceRevision,
    )
  )
    return undefined;
  const date = dateKey(dateFormat, Date.parse(row.from));
  const endDate = dateKey(dateFormat, Date.parse(row.through));
  const shape = HEALTH_PATTERN_METRICS[metric].shape;
  const expectedEnd = shape === 'overnight' ? shiftDate(date, 1) : date;
  if (endDate !== expectedEnd) return undefined;
  const begin = new Date(dayStart(date, dateFormat)).toISOString();
  const end = new Date(
    dayStart(shiftDate(expectedEnd, 1), dateFormat),
  ).toISOString();
  // Compare complete civil windows only. A partial edge does not earn a zero.
  if (
    compareTimestamps(begin, window.fromInclusive) < 0 ||
    compareTimestamps(end, window.toExclusive) > 0
  )
    return undefined;

  const unit = HEALTH_PATTERN_METRICS[metric].unit;
  let value = row.value;
  if (unit === 'local-minute') {
    const last =
      metric === 'wake-clock' ||
      metric === 'workout-end-clock' ||
      metric === 'last-recorded-meal-clock';
    const minute = healthPatternClockMinute(
      clockFormat,
      last ? row.through : row.from,
    );
    // Bedtime uses a noon-anchored clock so midnight does not reverse order.
    value = metric === 'bedtime-clock' ? (minute + 720) % 1440 : minute;
  }
  const zeroAllowed =
    shape === 'civil-day' && (unit === 'count' || unit === 'minutes');
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    (!zeroAllowed && unit !== 'local-minute' && value === 0) ||
    (unit === 'count' && !Number.isSafeInteger(value)) ||
    (unit === 'seconds' &&
      value > (Date.parse(row.through) - Date.parse(row.from)) / 1000)
  )
    return undefined;
  return {
    date,
    firstAt: row.from,
    lastAt: row.through,
    value,
    references: row.references,
  };
}

function points(
  series: HealthPatternSeries,
  dateFormat: Intl.DateTimeFormat,
  clockFormat: Intl.DateTimeFormat,
) {
  const result = new Map<string, Point | null>();
  for (const row of series.observations) {
    const value = point(
      row,
      series.metric,
      series.scope.window,
      dateFormat,
      clockFormat,
    );
    if (value) result.set(value.date, result.has(value.date) ? null : value);
  }
  return result;
}

function compatible(series: HealthPatternSeries, metric: HealthPatternMetric) {
  return (
    series.metric === metric &&
    series.projection === HEALTH_PATTERN_PROJECTION[metric] &&
    series.unit === HEALTH_PATTERN_METRICS[metric].unit &&
    !!series.sourceKey.trim() &&
    series.observations.every(row => row.sourceKey === series.sourceKey)
  );
}

/** Pure matching over owner-authorized sources, no reads or dispatch. Report
 * service must revalidate the exact snapshot and detailed refs before use. */
export function matchHealthPatternPairs(
  proposed: HealthPatternPlan,
  exposure: HealthPatternSeries,
  outcome: HealthPatternSeries,
):
  | { readonly status: 'non_comparable' }
  | {
      readonly status: 'paired';
      readonly pairs: readonly HealthPatternPair[];
    } {
  const plan = healthPatternPlanFor(
    proposed.exposure,
    proposed.outcome,
    proposed.alignment,
    proposed.group,
  );
  if (
    !plan ||
    plan.id !== proposed.id ||
    exposure.scope !== outcome.scope ||
    !compatible(exposure, proposed.exposure) ||
    !compatible(outcome, proposed.outcome)
  )
    return { status: 'non_comparable' };
  const { window } = exposure.scope;
  let dateFormat: Intl.DateTimeFormat;
  let clockFormat: Intl.DateTimeFormat;
  try {
    dateFormat = validateHealthContextWindow(window).formatter;
    clockFormat = healthPatternClockFormatter(window.timeZone);
  } catch {
    return { status: 'non_comparable' };
  }
  const left = points(exposure, dateFormat, clockFormat);
  const right = points(outcome, dateFormat, clockFormat);
  const pairs = [...left.keys()].sort().flatMap(date => {
    const matchedDate =
      plan.alignment === 'following_civil_day' ? shiftDate(date, 1) : date;
    const x = left.get(date);
    const y = right.get(matchedDate);
    // Same-night exposure must actually precede bedtime, not just share its day.
    if (
      !x ||
      !y ||
      (plan.alignment === 'same_night' &&
        compareTimestamps(x.lastAt, y.firstAt) >= 0)
    )
      return [];
    return [
      {
        exposureDate: date,
        outcomeDate: matchedDate,
        exposure: x.value,
        outcome: y.value,
        exposureReferences: x.references,
        outcomeReferences: y.references,
      },
    ];
  });
  return { status: 'paired', pairs };
}
