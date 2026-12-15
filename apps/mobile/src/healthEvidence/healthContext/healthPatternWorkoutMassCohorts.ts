import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import type { HealthPatternAvailability } from './healthPatternEligibility';
import { measuredAvailability } from './healthPatternSummaryCohort';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';

const workoutMetrics = [
  ['workout-active-minutes', 'activeMinutes'],
  ['workout-elapsed-minutes', 'elapsedMinutes'],
  ['workout-sessions', 'sessions'],
] as const;

/** Capability means an exact executable catalog record, not a model's claim. */
export function selectedWorkoutMassMetric(plan: HealthPatternPlan) {
  if (
    healthPatternPlanById(plan.id) !== plan ||
    plan.outcome !== 'body-mass' ||
    plan.alignment !== 'same_civil_day' ||
    plan.group !== 'lower_vs_upper_observed'
  )
    return;
  return workoutMetrics.find(([metric]) => metric === plan.exposure)?.[0];
}

/** Match the selected reader without loading underlying records. Cohorts
 * report the raw workout member count plus one measured kg reference per day. */
export function workoutMassAvailability(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  singletonMassDays: ReadonlySet<string>,
  canSelect: (plan: HealthPatternPlan) => boolean,
): HealthPatternAvailability[] {
  const pairs = [...workouts].flatMap(([date, workout]) =>
    singletonMassDays.has(date) ? [workout] : [],
  );
  if (
    pairs.reduce((sum, day) => sum + day.sessions, 0) >
    maximumSelectedWorkoutMembers
  )
    return [];
  return workoutMetrics.flatMap(([metric, amount]) =>
    measuredAvailability(
      metric,
      'body-mass',
      pairs.map(workout => ({
        exposure: workout[amount],
        selectedReferenceCount: workout.sessions + 1,
      })),
    ).filter(({ planId }) => {
      const plan = healthPatternPlanById(planId);
      return plan !== undefined && canSelect(plan);
    }),
  );
}
