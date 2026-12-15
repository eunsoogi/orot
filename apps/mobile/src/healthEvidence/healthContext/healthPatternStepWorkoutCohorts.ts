import {
  healthPatternPlanFor,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  maximumSelectedStepPackets,
  type readHealthPatternStepMembership,
} from './healthPatternStepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';

const workoutProjection = {
  'workout-active-minutes': 'activeMinutes',
  'workout-elapsed-minutes': 'elapsedMinutes',
  'workout-sessions': 'sessions',
} as const;
type WorkoutMetric = keyof typeof workoutProjection;

export function stepWorkoutPlan(plan: HealthPatternPlan) {
  const exact = healthPatternPlanFor(
    plan.exposure,
    plan.outcome,
    plan.alignment,
    plan.group,
  );
  if (
    exact !== plan ||
    plan.exposure !== 'steps' ||
    plan.alignment !== 'same_civil_day' ||
    !Object.hasOwn(workoutProjection, plan.outcome)
  )
    return undefined;
  return { plan, metric: plan.outcome as WorkoutMetric };
}

export function pairStepWorkoutDays(
  steps: Awaited<ReturnType<typeof readHealthPatternStepMembership>>,
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
) {
  const pairs = [...steps].flatMap(([date, day]) => {
    const workout = workouts.get(date);
    return workout ? [{ date, day, workout }] : [];
  });
  // Count all selected detail, including median ties; neither operand may be
  // clipped to fit. The later shared result cap counts only published refs.
  return pairs.reduce((sum, pair) => sum + pair.day.packetCount, 0) <=
    maximumSelectedStepPackets &&
    pairs.reduce((sum, pair) => sum + pair.workout.sessions, 0) <=
      maximumSelectedWorkoutMembers
    ? pairs
    : [];
}

/** Recorded daily steps may include the workout itself. This is a within-day
 * association of observed days, not a causal or independent contribution. */
export function stepWorkoutAvailability(
  summary: {
    stepMembership: Awaited<ReturnType<typeof readHealthPatternStepMembership>>;
    workoutDays: ReadonlyMap<string, PatternWorkoutDay>;
  },
  canSelect?: (plan: HealthPatternPlan) => boolean,
) {
  if (!canSelect) return [];
  const pairs = pairStepWorkoutDays(
    summary.stepMembership,
    summary.workoutDays,
  );
  return Object.keys(workoutProjection).flatMap(outcome => {
    const plan = healthPatternPlanFor(
      'steps',
      outcome,
      'same_civil_day',
      'lower_vs_upper_observed',
    );
    if (!plan || !canSelect(plan)) return [];
    return measuredAvailability(
      'steps',
      outcome,
      pairs.map(({ day, workout }) => ({
        exposure: day.steps,
        selectedReferenceCount: 1 + workout.sessions,
      })),
    );
  });
}
