import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';
import { shiftDate } from './calendarDate';
import {
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import { measuredAvailability } from './healthPatternSummaryCohort';

const workoutMetrics = [
  ['workout-active-minutes', 'activeMinutes'],
  ['workout-elapsed-minutes', 'elapsedMinutes'],
  ['workout-sessions', 'sessions'],
] as const;

const clocks = [
  ['workout-start-clock', 'firstStartAt'],
  ['workout-end-clock', 'latestEndAt'],
] as const;

/** The same closed plan witness is used in preparation and selected dispatch. */
export function selectedNextWorkoutMassMetric(plan: HealthPatternPlan) {
  return healthPatternPlanById(plan.id) === plan &&
    plan.outcome === 'body-mass' &&
    plan.alignment === 'following_civil_day'
    ? plan.group === 'lower_vs_upper_observed'
      ? workoutMetrics.find(([metric]) => metric === plan.exposure)?.[0]
      : plan.group === 'earlier_vs_later_observed'
        ? clocks.find(([metric]) => metric === plan.exposure)?.[0]
        : undefined
    : undefined;
}

/** Weight dates are already verified singleton points in complete days. No
 * workout contributors, weight values, or source identifiers leave the summary. */
export function nextWorkoutMassAvailability(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  weightDates: ReadonlySet<string>,
  canSelect: (plan: HealthPatternPlan) => boolean,
  timeZone?: string,
) {
  const pairs = [...workouts].flatMap(([date, workout]) =>
    weightDates.has(shiftDate(date, 1)) ? [workout] : [],
  );
  if (
    pairs.reduce((count, episode) => count + episode.sessions, 0) >
    maximumSelectedWorkoutMembers
  )
    return [];
  const volumes = workoutMetrics.flatMap(([metric, value]) =>
    measuredAvailability(
      metric,
      'body-mass',
      pairs.map(episode => ({
        exposure: episode[value],
        selectedReferenceCount: episode.sessions + 1,
      })),
      'following_civil_day',
    ),
  );
  const format = timeZone ? healthPatternClockFormatter(timeZone) : undefined;
  const timed =
    format && pairs.every(day => day.clockBounds)
      ? clocks.flatMap(([metric, endpoint]) =>
          measuredAvailability(
            metric,
            'body-mass',
            pairs.flatMap(day =>
              day.clockBounds
                ? [
                    {
                      exposure: healthPatternClockMinute(
                        format,
                        day.clockBounds[endpoint],
                      ),
                      selectedReferenceCount: day.sessions + 1,
                    },
                  ]
                : [],
            ),
            'following_civil_day',
            'earlier_vs_later_observed',
          ),
        )
      : [];
  return [...volumes, ...timed].filter(({ planId }) => {
    const plan = healthPatternPlanById(planId);
    return plan !== undefined && canSelect(plan);
  });
}
