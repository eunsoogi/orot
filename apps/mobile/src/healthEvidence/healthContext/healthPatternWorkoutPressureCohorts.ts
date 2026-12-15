import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import { shiftDate } from './calendarDate';
import {
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import { measuredAvailability } from './healthPatternSummaryCohort';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';

const exposures = [
  ['workout-active-minutes', 'activeMinutes'],
  ['workout-elapsed-minutes', 'elapsedMinutes'],
  ['workout-sessions', 'sessions'],
] as const;
const outcomes = ['systolic-pressure', 'diastolic-pressure'] as const;
const clocks = [
  ['workout-start-clock', 'firstStartAt'],
  ['workout-end-clock', 'latestEndAt'],
] as const;

/** Current canonical catalogue object binds the observational question. */
export function workoutPressurePlan(plan: HealthPatternPlan) {
  if (
    healthPatternPlanById(plan.id) !== plan ||
    (plan.alignment !== 'same_civil_day' &&
      plan.alignment !== 'following_civil_day')
  )
    return;
  const volume =
    plan.group === 'lower_vs_upper_observed'
      ? exposures.find(([metric]) => metric === plan.exposure)?.[0]
      : undefined;
  const clock =
    plan.alignment === 'following_civil_day' &&
    plan.group === 'earlier_vs_later_observed'
      ? clocks.find(([metric]) => metric === plan.exposure)?.[0]
      : undefined;
  const workout = volume ?? clock;
  const pressure = outcomes.find(metric => metric === plan.outcome);
  return workout && pressure
    ? { workout, pressure, alignment: plan.alignment }
    : undefined;
}

/** The caller supplies days with validated concurrent pressure components.
 * Only the chosen component contributes one source reference. */
export function workoutPressureAvailability(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  pressureDates: ReadonlySet<string>,
  canSelect: (plan: HealthPatternPlan) => boolean,
  timeZone?: string,
) {
  const alignments = ['same_civil_day', 'following_civil_day'] as const;
  return alignments.flatMap(alignment => {
    const dates = new Set(
      [...pressureDates].map(date =>
        workoutDateForPressureDay(date, alignment),
      ),
    );
    const days = [...workouts].flatMap(([date, workout]) =>
      dates.has(date) ? [workout] : [],
    );
    if (
      days.reduce((sum, workout) => sum + workout.sessions, 0) >
      maximumSelectedWorkoutMembers
    )
      return [];
    const volumes = exposures.flatMap(([metric, property]) =>
      outcomes.flatMap(pressure =>
        measuredAvailability(
          metric,
          pressure,
          days.map(workout => ({
            exposure: workout[property],
            selectedReferenceCount: workout.sessions + 1,
          })),
          alignment,
        ).filter(({ planId }) => {
          const exact = healthPatternPlanById(planId);
          return exact !== undefined && canSelect(exact);
        }),
      ),
    );
    if (alignment !== 'following_civil_day' || !timeZone) return volumes;
    const format = healthPatternClockFormatter(timeZone);
    const timed = days.flatMap(day =>
      day.clockBounds ? [{ ...day, clockBounds: day.clockBounds }] : [],
    );
    return [
      ...volumes,
      ...clocks.flatMap(([metric, endpoint]) =>
        outcomes.flatMap(pressure =>
          measuredAvailability(
            metric,
            pressure,
            timed.map(day => ({
              exposure: healthPatternClockMinute(
                format,
                day.clockBounds[endpoint],
              ),
              selectedReferenceCount: day.sessions + 1,
            })),
            alignment,
            'earlier_vs_later_observed',
          ).filter(({ planId }) => {
            const exact = healthPatternPlanById(planId);
            return exact !== undefined && canSelect(exact);
          }),
        ),
      ),
    ];
  });
}

type WorkoutPressureAlignment = 'same_civil_day' | 'following_civil_day';

/** Reverse-map the required pressure observation's civil day. This is not
 * elapsed 24-hour arithmetic, and never substitutes a same-day timestamp. */
export function workoutDateForPressureDay(
  pressureDate: string,
  alignment: WorkoutPressureAlignment,
) {
  return alignment === 'following_civil_day'
    ? shiftDate(pressureDate, -1)
    : pressureDate;
}
