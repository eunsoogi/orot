import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  maximumSelectedSleepMembers,
  type PatternSleepEpisode,
} from './healthPatternSleepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';

const sleepMetrics = [
  ['asleep-duration', 'asleepSeconds', 'lower_vs_upper_observed'],
  ['bedtime-clock', 'bedtime', 'earlier_vs_later_observed'],
  ['wake-clock', 'wake', 'earlier_vs_later_observed'],
] as const;

/** The same closed plan witness is used in preparation and selected dispatch. */
export function selectedSleepMassMetric(plan: HealthPatternPlan) {
  return healthPatternPlanById(plan.id) === plan &&
    plan.outcome === 'body-mass' &&
    plan.alignment === 'following_civil_day'
    ? sleepMetrics.find(([metric]) => metric === plan.exposure)?.[0]
    : undefined;
}

/** Weight dates are already verified singleton points in complete days. No
 * sleep contributors, weight values, or source identifiers leave the summary. */
export function sleepMassAvailability(
  episodes: readonly PatternSleepEpisode[],
  weightDates: ReadonlySet<string>,
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  const pairs = episodes.filter(episode => weightDates.has(episode.wakeDate));
  if (
    pairs.reduce((count, episode) => count + episode.memberCount, 0) >
    maximumSelectedSleepMembers
  )
    return [];
  return sleepMetrics.flatMap(([metric, value, group]) =>
    measuredAvailability(
      metric,
      'body-mass',
      pairs.map(episode => ({
        exposure: episode[value],
        selectedReferenceCount: episode.memberCount + 1,
      })),
      'following_civil_day',
      group,
    ).filter(({ planId }) => {
      const plan = healthPatternPlanById(planId);
      return plan !== undefined && canSelect(plan);
    }),
  );
}
