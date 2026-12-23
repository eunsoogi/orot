import {
  healthPatternPlanFor,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import type { PatternSleepEpisode } from './healthPatternSleepAggregate';
import type { readHealthPatternStepMembership } from './healthPatternStepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';

/** Every sleep measure a comparison can use, with its episode field. */
export const patternSleepFields = [
  ['asleep-duration', 'asleepSeconds', 'lower_vs_upper_observed'],
  ['bedtime-clock', 'bedtime', 'earlier_vs_later_observed'],
  ['wake-clock', 'wake', 'earlier_vs_later_observed'],
  ['deep-sleep-duration', 'deepSeconds', 'lower_vs_upper_observed'],
  ['rem-sleep-duration', 'remSeconds', 'lower_vs_upper_observed'],
] as const;
const beforeBedMetrics = [
  'asleep-duration',
  'bedtime-clock',
  'wake-clock',
] as const;
type Pair = { episode: PatternSleepEpisode; packets: number };
type Steps = Awaited<ReturnType<typeof readHealthPatternStepMembership>>;

export function selectedSleepStepsMetric(plan: HealthPatternPlan) {
  if (
    plan.outcome !== 'steps' ||
    plan.alignment !== 'following_civil_day' ||
    healthPatternPlanFor(
      plan.exposure,
      plan.outcome,
      plan.alignment,
      plan.group,
    ) !== plan
  )
    return;
  return patternSleepFields.find(row => row[0] === plan.exposure)?.[0];
}

export function selectedStepsSleepMetric(plan: HealthPatternPlan) {
  if (
    plan.exposure !== 'steps' ||
    plan.alignment !== 'same_night' ||
    healthPatternPlanFor(
      plan.exposure,
      plan.outcome,
      plan.alignment,
      plan.group,
    ) !== plan
  )
    return;
  return beforeBedMetrics.find(metric => metric === plan.outcome);
}

function bounded(pairs: readonly Pair[], memberLimit: number) {
  return pairs.reduce((total, pair) => total + pair.episode.memberCount, 0) <=
    memberLimit &&
    pairs.reduce((total, pair) => total + pair.packets, 0) <= memberLimit
    ? pairs
    : [];
}

/** Full exact source-matched day only. An equal or later packet end never
 * authorizes such a day; do not truncate the packet count at bedtime. */
export function pairedBeforeBedStepDays(
  episodes: readonly PatternSleepEpisode[],
  steps: Steps,
  memberLimit: number,
) {
  return bounded(
    episodes.flatMap(episode => {
      const day = steps.get(episode.bedtimeDate);
      return day && day.latestEndKey < episode.onsetKey
        ? [{ episode, packets: day.packetCount }]
        : [];
    }),
    memberLimit,
  );
}

export function measuredSleepValue(
  episode: PatternSleepEpisode,
  field: (typeof patternSleepFields)[number][1],
) {
  return field === 'deepSeconds' || field === 'remSeconds'
    ? episode.stageSeconds?.[field] || undefined
    : episode[field];
}

/** Wake-day Steps must be a positively observed same-source packet set.
 * The full matched set fits raw reader caps before median ties are removed. */
export function pairedSleepStepDays(
  episodes: readonly PatternSleepEpisode[],
  steps: Steps,
  metric: (typeof patternSleepFields)[number][0],
  memberLimit: number,
) {
  const field = patternSleepFields.find(([name]) => metric === name)?.[1];
  if (!field) return [];
  const pairs = episodes.flatMap(episode => {
    const day = steps.get(episode.wakeDate);
    const exposure = measuredSleepValue(episode, field);
    return day && exposure !== undefined
      ? [{ episode, packets: day.packetCount, exposure }]
      : [];
  });
  return pairs.reduce((total, pair) => total + pair.episode.memberCount, 0) <=
    memberLimit &&
    pairs.reduce((total, pair) => total + pair.packets, 0) <= memberLimit
    ? pairs
    : [];
}

/** One Steps citation represents the complete ordered packet set for that day. */
export function sleepStepsAvailability(
  summary: {
    readonly sleepEpisodes: readonly PatternSleepEpisode[];
    readonly stepMembership: Steps;
  },
  memberLimit: number,
) {
  const following = patternSleepFields.flatMap(([metric, , group]) =>
    measuredAvailability(
      metric,
      'steps',
      pairedSleepStepDays(
        summary.sleepEpisodes,
        summary.stepMembership,
        metric,
        memberLimit,
      ).map(({ episode, exposure }) => ({
        exposure,
        selectedReferenceCount: episode.memberCount + 1,
      })),
      'following_civil_day',
      group,
    ),
  );
  const beforeBed = pairedBeforeBedStepDays(
    summary.sleepEpisodes,
    summary.stepMembership,
    memberLimit,
  );
  return [
    ...following,
    ...beforeBedMetrics.flatMap(metric =>
      measuredAvailability(
        'steps',
        metric,
        beforeBed.map(({ episode }) => ({
          exposure: summary.stepMembership.get(episode.bedtimeDate)!.steps,
          selectedReferenceCount: episode.memberCount + 1,
        })),
        'same_night',
        'lower_vs_upper_observed',
      ),
    ),
  ];
}
