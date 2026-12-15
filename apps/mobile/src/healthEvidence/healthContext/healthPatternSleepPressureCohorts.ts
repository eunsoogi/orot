import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import { measuredAvailability } from './healthPatternSummaryCohort';
import {
  maximumSelectedSleepMembers,
  type PatternSleepEpisode,
} from './healthPatternSleepAggregate';
import {
  pairedPatternPressure,
  type PatternPressureMetric,
} from './healthPatternPairedPressure';
import type { HealthQuantitySeries } from './types';

const sleepMetrics = [
  ['asleep-duration', 'asleepSeconds', 'lower_vs_upper_observed'],
  ['bedtime-clock', 'bedtime', 'earlier_vs_later_observed'],
  ['wake-clock', 'wake', 'earlier_vs_later_observed'],
] as const;

export function sleepPressureOperands(plan: HealthPatternPlan) {
  if (
    plan !== healthPatternPlanById(plan.id) ||
    plan.alignment !== 'following_civil_day' ||
    (plan.outcome !== 'systolic-pressure' &&
      plan.outcome !== 'diastolic-pressure')
  )
    return;
  const sleeper = sleepMetrics.find(
    ([metric, , group]) => metric === plan.exposure && group === plan.group,
  );
  return sleeper && { sleep: sleeper[0], pressure: plan.outcome };
}

export function sleepPressureAvailability(
  episodes: readonly Pick<
    PatternSleepEpisode,
    'wakeDate' | 'memberCount' | 'asleepSeconds' | 'bedtime' | 'wake'
  >[],
  quantities: readonly HealthQuantitySeries[],
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  const pressureMetrics: readonly PatternPressureMetric[] = [
    'systolic-pressure',
    'diastolic-pressure',
  ];
  return pressureMetrics.flatMap(pressure => {
    const points = pairedPatternPressure(quantities, pressure);
    if (!points) return [];
    const dates = new Set(points.points.map(point => point.date));
    const matched = episodes.filter(episode => dates.has(episode.wakeDate));
    if (
      matched.reduce((sum, episode) => sum + episode.memberCount, 0) >
      maximumSelectedSleepMembers
    )
      return [];
    return sleepMetrics.flatMap(([exposure, value, group]) =>
      measuredAvailability(
        exposure,
        pressure,
        matched.map(episode => ({
          exposure: episode[value],
          selectedReferenceCount: episode.memberCount + 1,
        })),
        'following_civil_day',
        group,
      ).filter(item => {
        const plan = healthPatternPlanById(item.planId);
        return plan !== undefined && canSelect(plan);
      }),
    );
  });
}
