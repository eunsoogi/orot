import type { HealthPatternPlan } from './healthPatternCatalog';
import { MAX_SELECTED_HEALTH_PATTERN_REFERENCES } from './healthPatternEligibility';
import type { PatternSleepEpisode } from './healthPatternSleepAggregate';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from './healthPatternWeekdayWeekend';

const metrics = ['asleep-duration', 'bedtime-clock', 'wake-clock'] as const;

export function selectedSleepWeekPartMetric(plan: HealthPatternPlan) {
  const metric = weekdayWeekendMetric(plan);
  return metrics.find(candidate => candidate === metric);
}

/** A night belongs to its local bedtime date even when it ends on the
 * opposite side of the week. Count every real member, never duplicate the
 * same operand in the citation limit. */
export function sleepWeekPartAvailability(
  episodes: readonly PatternSleepEpisode[],
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  const membership = new Map(
    episodes.map(episode => [episode.bedtimeDate, episode.memberCount]),
  );
  const count = [...membership.values()].reduce((sum, value) => sum + value, 0);
  if (
    membership.size !== episodes.length ||
    count > MAX_SELECTED_HEALTH_PATTERN_REFERENCES
  )
    return [];
  return metrics.flatMap(metric =>
    weekdayWeekendAvailability(
      metric,
      [...membership.keys()],
      canSelect,
      date => membership.get(date) ?? 0,
    ),
  );
}
