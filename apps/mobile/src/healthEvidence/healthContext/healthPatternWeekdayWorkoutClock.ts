import type { HealthPatternPlan } from './healthPatternCatalog';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from './healthPatternWeekdayWeekend';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';
import { isPatternWorkoutClock } from './selectedPatternWorkoutOperand';

export function weekdayWorkoutClockMetric(plan: HealthPatternPlan) {
  const metric = weekdayWeekendMetric(plan);
  return metric && isPatternWorkoutClock(metric) ? metric : undefined;
}

/** Reuse only the existing per-civil-day clock witnesses; unsigned or
 * truncated workout aggregates do not stand in for observed times. */
export function weekdayWorkoutClockAvailability(
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  const qualified = [...workouts].filter(([, workout]) => workout.clockBounds);
  if (
    qualified.reduce((total, [, workout]) => total + workout.sessions, 0) >
    maximumSelectedWorkoutMembers
  )
    return [];
  const counts = new Map(
    qualified.map(([date, workout]) => [date, workout.sessions]),
  );
  return (['workout-start-clock', 'workout-end-clock'] as const).flatMap(
    metric =>
      weekdayWeekendAvailability(
        metric,
        [...counts.keys()],
        canSelect,
        date => counts.get(date) ?? 0,
      ),
  );
}
