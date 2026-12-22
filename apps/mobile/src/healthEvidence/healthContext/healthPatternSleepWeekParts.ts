import {
  recordedSleepPlan,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  MAX_SELECTED_HEALTH_PATTERN_REFERENCES,
  type HealthPatternAvailability,
} from './healthPatternEligibility';
import {
  maximumSelectedSleepMembers,
  type PatternSleepEpisode,
} from './healthPatternSleepAggregate';
import {
  splitObservedWeekParts,
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from './healthPatternWeekdayWeekend';

const metrics = ['asleep-duration', 'bedtime-clock', 'wake-clock'] as const;

export function selectedSleepWeekPartMetric(plan: HealthPatternPlan) {
  if (plan === recordedSleepPlan) return 'asleep-duration' as const;
  const metric = weekdayWeekendMetric(plan);
  return metrics.find(candidate => candidate === metric);
}

// Match the existing bounded multi-record source-view size. This is not an
// increase in the total budget or in raw-member reading limits.
const maximumMembersPerGroupedSource = 32;

/** `companions` counts the other references a comparison cites next to these
 * episodes, so both fit the same budget. */
export function sleepWeekPartReferenceMode(
  episodes: readonly PatternSleepEpisode[],
  companions = 0,
) {
  const counts = episodes.map(episode => episode.memberCount);
  if (counts.some(count => !Number.isSafeInteger(count) || count <= 0)) return;
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total + companions <= MAX_SELECTED_HEALTH_PATTERN_REFERENCES)
    return 'individual';
  if (
    total > maximumSelectedSleepMembers ||
    counts.length > MAX_SELECTED_HEALTH_PATTERN_REFERENCES
  )
    return;
  if (counts.every(count => count <= maximumMembersPerGroupedSource))
    return 'episode';
}

/** A night belongs to its local bedtime date even when it ends on the
 * opposite side of the week. Under the budget keep the existing member
 * references; above it count exact, independently openable episode receipts. */
export function sleepWeekPartAvailability(
  episodes: readonly PatternSleepEpisode[],
  canSelect: (plan: HealthPatternPlan) => boolean,
): HealthPatternAvailability[] {
  const membership = new Map(
    episodes.map(episode => [episode.bedtimeDate, episode.memberCount]),
  );
  const mode = sleepWeekPartReferenceMode(episodes);
  if (!episodes.length || membership.size !== episodes.length || !mode)
    return [];
  // Use the same complete nights, reference budget and receipt reader for a
  // descriptive average when a weekday/weekend comparison is impossible.
  const { lower, upper } = splitObservedWeekParts(
    episodes,
    episode => episode.bedtimeDate,
  );
  if (!lower.length || !upper.length) {
    if (!canSelect(recordedSleepPlan)) return [];
    return [
      {
        planId: recordedSleepPlan.id,
        coverage: 'observed',
        observationCount: episodes.length,
        selectedReferenceCount:
          mode === 'episode'
            ? episodes.length
            : episodes.reduce((sum, episode) => sum + episode.memberCount, 0),
      },
    ];
  }
  return metrics.flatMap(metric =>
    weekdayWeekendAvailability(
      metric,
      [...membership.keys()],
      canSelect,
      date => (mode === 'episode' ? 1 : (membership.get(date) ?? 0)),
    ),
  );
}
