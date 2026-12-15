import { civilDateTime } from './calendarDate';
import {
  healthPatternPlanById,
  healthPatternPlanFor,
  type HealthPatternMetric,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  MAX_SELECTED_HEALTH_PATTERN_REFERENCES,
  type HealthPatternAvailability,
} from './healthPatternEligibility';

export const weekdayWeekendGroup = 'weekday_vs_weekend_observed';
/** The date is already in the comparison's civil timezone. UTC here only
 * indexes the weekday of that date; no event instant is shifted to UTC. */
export function splitObservedWeekParts<T>(
  items: readonly T[],
  date: (item: T) => string,
) {
  const lower: T[] = [];
  const upper: T[] = [];
  for (const item of items) {
    const weekday = new Date(civilDateTime(date(item))).getUTCDay();
    (weekday === 0 || weekday === 6 ? upper : lower).push(item);
  }
  return { lower, upper, split: null };
}

export function weekdayWeekendMetric(plan: HealthPatternPlan) {
  return healthPatternPlanById(plan.id) === plan &&
    plan.group === weekdayWeekendGroup &&
    plan.alignment === 'same_civil_day' &&
    plan.exposure === plan.outcome
    ? plan.outcome
    : undefined;
}

/** Two cohorts only of actually observed local days. Every distinct day
 * resolves to the same one source ref in both arms, so count it once. */
export function weekdayWeekendAvailability(
  metric: HealthPatternMetric,
  observedDates: readonly string[],
  canSelect: (plan: HealthPatternPlan) => boolean,
  referencesForDate: (date: string) => number = () => 1,
): HealthPatternAvailability[] {
  const plan = healthPatternPlanFor(
    metric,
    metric,
    'same_civil_day',
    weekdayWeekendGroup,
  );
  if (
    !plan ||
    !canSelect(plan) ||
    new Set(observedDates).size !== observedDates.length
  )
    return [];
  const { lower, upper } = splitObservedWeekParts(observedDates, date => date);
  const counts = observedDates.map(referencesForDate);
  const selectedReferenceCount = counts.reduce((total, n) => total + n, 0);
  if (
    Math.min(lower.length, upper.length) < plan.minimumPerGroup ||
    counts.some(count => !Number.isSafeInteger(count) || count <= 0) ||
    selectedReferenceCount > MAX_SELECTED_HEALTH_PATTERN_REFERENCES
  )
    return [];
  return [
    {
      planId: plan.id,
      comparablePairs: observedDates.length,
      lowerCount: lower.length,
      upperCount: upper.length,
      coverage: 'comparable',
      selectedReferenceCount,
    },
  ];
}
