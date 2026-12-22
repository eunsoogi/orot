import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from './healthPatternCatalog';
import {
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import type { HealthPatternAvailability } from './healthPatternEligibility';
import type { PatternSleepEpisode } from './healthPatternSleepAggregate';
import { measuredAvailability } from './healthPatternSummaryCohort';
import type { PatternWorkoutDay } from './healthPatternWorkoutAggregate';

const sleepMetrics = [
  ['asleep-duration', 'asleepSeconds', 'lower_vs_upper_observed'],
  ['bedtime-clock', 'bedtime', 'earlier_vs_later_observed'],
  ['wake-clock', 'wake', 'earlier_vs_later_observed'],
] as const;
const workoutMetrics = [
  ['workout-active-minutes', 'activeMinutes'],
  ['workout-elapsed-minutes', 'elapsedMinutes'],
  ['workout-sessions', 'sessions'],
] as const;

type Membership = { sleep: PatternSleepEpisode; workout: PatternWorkoutDay };

/** Selection first hydrates all comparable dates; only then does the result
 * omit median ties. Check both complete selected-scope transport limits before
 * calculating the smaller emitted-reference count. Neither set is shortened. */
function withinSelectedMembership(
  pairs: readonly Membership[],
  memberLimit: number,
) {
  return (
    pairs.reduce((sum, pair) => sum + pair.sleep.memberCount, 0) <=
      memberLimit &&
    pairs.reduce((sum, pair) => sum + pair.workout.sessions, 0) <= memberLimit
  );
}

/** One rule per real operand pair, using the same day and ordering as the
 * selected comparator. The service must positively own both selected
 * projections before any additional plan enters recommendation. */
export function sleepWorkoutAvailability(
  sleep: readonly PatternSleepEpisode[],
  workouts: ReadonlyMap<string, PatternWorkoutDay>,
  canSelect: (plan: HealthPatternPlan) => boolean,
  memberLimit: number,
  timeZone?: string,
): HealthPatternAvailability[] {
  const followingPairs = sleep.flatMap(episode => {
    const workout = workouts.get(episode.wakeDate);
    return workout ? [{ sleep: episode, workout }] : [];
  });
  const beforeBedPairs = sleep.flatMap(episode => {
    const workout = workouts.get(episode.bedtimeDate);
    // A later or coincident session never counts as an exposure preceding
    // that night's sleep, even when it falls on the same civil date.
    return workout && workout.latestEndKey < episode.onsetKey
      ? [{ sleep: episode, workout }]
      : [];
  });
  const followingFits = withinSelectedMembership(followingPairs, memberLimit);
  const sameNightFits = withinSelectedMembership(beforeBedPairs, memberLimit);
  const existing = sleepMetrics.flatMap(([sleepMetric, member, group]) =>
    workoutMetrics.flatMap(([workoutMetric, amount]) => {
      const followingDay = followingFits
        ? measuredAvailability(
            sleepMetric,
            workoutMetric,
            followingPairs.map(pair => ({
              exposure: pair.sleep[member],
              selectedReferenceCount:
                pair.sleep.memberCount + pair.workout.sessions,
            })),
            'following_civil_day',
            group,
          )
        : [];
      const beforeBed =
        sameNightFits && workoutMetric !== 'workout-sessions'
          ? measuredAvailability(
              workoutMetric,
              sleepMetric,
              beforeBedPairs.map(pair => ({
                exposure: pair.workout[amount],
                selectedReferenceCount:
                  pair.sleep.memberCount + pair.workout.sessions,
              })),
              'same_night',
            )
          : [];
      return [...followingDay, ...beforeBed].filter(item => {
        const plan = healthPatternPlanById(item.planId);
        return plan !== undefined && canSelect(plan);
      });
    }),
  );
  return [
    ...existing,
    ...followingClockAvailability(followingPairs, canSelect, memberLimit),
    ...(timeZone
      ? beforeBedClockAvailability(
          beforeBedPairs,
          timeZone,
          canSelect,
          memberLimit,
        )
      : []),
  ];
}

export function supportsFollowingWorkoutClockSleepMetric(
  metric: string,
): boolean {
  return (
    metric === 'asleep-duration' ||
    metric === 'bedtime-clock' ||
    metric === 'wake-clock'
  );
}

/** A following-day clock only enters recommendation when its window has the
 * same verified session bounds required by the selected clock reader. */
function followingClockAvailability(
  pairs: readonly Membership[],
  canSelect: (plan: HealthPatternPlan) => boolean,
  memberLimit: number,
) {
  const eligible = pairs.filter(({ workout }) => workout.clockBounds);
  if (!withinSelectedMembership(eligible, memberLimit)) return [];
  return sleepMetrics
    .filter(([metric]) => supportsFollowingWorkoutClockSleepMetric(metric))
    .flatMap(([sleepMetric, member, group]) =>
      (['workout-start-clock', 'workout-end-clock'] as const).flatMap(metric =>
        measuredAvailability(
          sleepMetric,
          metric,
          eligible.map(pair => ({
            exposure: pair.sleep[member],
            selectedReferenceCount:
              pair.sleep.memberCount + pair.workout.sessions,
          })),
          'following_civil_day',
          group,
        ).filter(item => {
          const plan = healthPatternPlanById(item.planId);
          return plan !== undefined && canSelect(plan);
        }),
      ),
    );
}

/** First or last actual exercise clock must be from a complete, strictly pre-sleep day. */
function beforeBedClockAvailability(
  pairs: readonly Membership[],
  timeZone: string,
  canSelect: (plan: HealthPatternPlan) => boolean,
  memberLimit: number,
) {
  const eligible = pairs.filter(pair => pair.workout.clockBounds);
  if (!withinSelectedMembership(eligible, memberLimit)) return [];
  const format = healthPatternClockFormatter(timeZone);
  return sleepMetrics.flatMap(([sleepMetric]) =>
    (
      [
        ['workout-start-clock', 'firstStartAt'],
        ['workout-end-clock', 'latestEndAt'],
      ] as const
    ).flatMap(([metric, endpoint]) =>
      measuredAvailability(
        metric,
        sleepMetric,
        eligible.map(pair => ({
          exposure: healthPatternClockMinute(
            format,
            pair.workout.clockBounds![endpoint],
          ),
          selectedReferenceCount:
            pair.sleep.memberCount + pair.workout.sessions,
        })),
        'same_night',
        'earlier_vs_later_observed',
      ).filter(item => {
        const plan = healthPatternPlanById(item.planId);
        return plan !== undefined && canSelect(plan);
      }),
    ),
  );
}
