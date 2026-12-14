import type { HealthPatternPlan } from './healthPatternCatalog';
import {
  maximumSelectedWorkoutMembers,
  type PatternWorkoutDay,
} from './healthPatternWorkoutAggregate';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from './healthPatternWeekdayWeekend';

const workoutMetrics = [
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
] as const;

export function selectedWeekdayWeekendWorkoutMetric(plan: HealthPatternPlan) {
  const metric = weekdayWeekendMetric(plan);
  return workoutMetrics.find(workoutMetric => workoutMetric === metric);
}

/** Compare only days with observed, complete workout contributors. */
export function workoutWeekdayWeekendAvailability(
  days: ReadonlyMap<string, PatternWorkoutDay>,
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  const eligible = [...days].filter(([, day]) => day.sessions > 0);
  if (
    eligible.reduce((sum, [, day]) => sum + day.sessions, 0) >
    maximumSelectedWorkoutMembers
  )
    return [];
  const dates = eligible.map(([date]) => date);
  return workoutMetrics.flatMap(metric =>
    weekdayWeekendAvailability(
      metric,
      dates,
      canSelect,
      date => days.get(date)?.sessions ?? 0,
    ),
  );
}
