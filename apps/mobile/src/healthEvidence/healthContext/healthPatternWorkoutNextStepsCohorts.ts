import type { PatternMeasurementAggregate } from './healthPatternMeasurementReader';
import { sleepWorkoutAvailability } from './healthPatternSleepWorkoutCohorts';
import {
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import { shiftDate } from './calendarDate';
import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import type { HealthPatternAvailability } from './healthPatternEligibility';
import { maximumSelectedStepPackets } from './healthPatternStepAggregate';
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

const clocks = [
  ['workout-start-clock', 'firstStartAt'],
  ['workout-end-clock', 'latestEndAt'],
] as const;

export function selectedWorkoutNextStepsMetric(plan: HealthPatternPlan) {
  if (
    healthPatternPlanById(plan.id) !== plan ||
    plan.outcome !== 'steps' ||
    plan.alignment !== 'following_civil_day'
  )
    return;
  return plan.group === 'earlier_vs_later_observed'
    ? clocks.find(([metric]) => metric === plan.exposure)?.[0]
    : workoutMetrics.find(([metric]) => metric === plan.exposure)?.[0];
}

export function selectedWorkoutSameStepsMetric(plan: HealthPatternPlan) {
  return healthPatternPlanById(plan.id) === plan &&
    plan.outcome === 'steps' &&
    plan.alignment === 'same_civil_day' &&
    plan.group === 'earlier_vs_later_observed'
    ? clocks.find(([metric]) => metric === plan.exposure)?.[0]
    : undefined;
}

/** The shared matcher also advances a civil date, never 24 elapsed hours.
 * Only actual observed right-hand days have membership. */
export function matchFollowingObservedSteps<T>(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  steps: ReadonlyMap<string, T>,
  dayOffset: 0 | 1 = 1,
) {
  return [...workouts].flatMap(([workoutDate, workout]) => {
    const stepDate = dayOffset === 0 ? workoutDate : shiftDate(workoutDate, 1);
    const observed = steps.get(stepDate);
    return observed === undefined
      ? []
      : [{ workoutDate, workout, stepDate, steps: observed }];
  });
}

/** Grouped Steps consume one output reference per pair, while raw packet
 * count still enforces the unchanged private hydration bound. */
export function workoutNextStepsAvailability(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  steps: ReadonlyMap<string, { packetCount: number }>,
  canSelect: (plan: HealthPatternPlan) => boolean,
  timeZone: string,
  alignment: 'following_civil_day' | 'same_civil_day' = 'following_civil_day',
): HealthPatternAvailability[] {
  const sameDay = alignment === 'same_civil_day';
  const pairs = matchFollowingObservedSteps(
    workouts,
    steps,
    sameDay ? 0 : 1,
  ).filter(pair => !sameDay || pair.workout.clockBounds);
  if (
    pairs.reduce((sum, pair) => sum + pair.workout.sessions, 0) >
      maximumSelectedWorkoutMembers ||
    pairs.reduce((sum, pair) => sum + pair.steps.packetCount, 0) >
      maximumSelectedStepPackets
  )
    return [];
  const volume = sameDay
    ? []
    : workoutMetrics.flatMap(([metric, amount]) =>
        measuredAvailability(
          metric,
          'steps',
          pairs.map(({ workout }) => ({
            exposure: workout[amount],
            selectedReferenceCount: workout.sessions + 1,
          })),
          'following_civil_day',
        ).filter(({ planId }) => {
          const plan = healthPatternPlanById(planId);
          return plan !== undefined && canSelect(plan);
        }),
      );
  const format = healthPatternClockFormatter(timeZone);
  const clockPairs = pairs.filter(pair => pair.workout.clockBounds);
  const timing = clocks.flatMap(([metric, endpoint]) =>
    measuredAvailability(
      metric,
      'steps',
      clockPairs.map(({ workout }) => ({
        exposure: healthPatternClockMinute(
          format,
          workout.clockBounds![endpoint],
        ),
        selectedReferenceCount: workout.sessions + 1,
      })),
      alignment,
      'earlier_vs_later_observed',
    ).filter(({ planId }) => {
      const plan = healthPatternPlanById(planId);
      return plan !== undefined && canSelect(plan);
    }),
  );
  return [...volume, ...timing];
}

export function additionalPatternWorkoutAvailability(
  summary: Pick<
    PatternMeasurementAggregate,
    'sleepEpisodes' | 'workoutDays' | 'stepMembership'
  >,
  canSelect: (plan: HealthPatternPlan) => boolean,
  timeZone: string,
) {
  return [
    ...sleepWorkoutAvailability(
      summary.sleepEpisodes,
      summary.workoutDays,
      canSelect,
      timeZone,
    ),
    ...workoutNextStepsAvailability(
      summary.workoutDays,
      summary.stepMembership,
      canSelect,
      timeZone,
    ),
    ...workoutNextStepsAvailability(
      summary.workoutDays,
      summary.stepMembership,
      canSelect,
      timeZone,
      'same_civil_day',
    ),
  ];
}
