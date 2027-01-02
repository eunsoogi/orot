import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import {
  healthPatternPlanFor,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import { supportsFollowingWorkoutClockSleepMetric } from '../../healthEvidence/healthContext/healthPatternSleepWorkoutCohorts';
import { readHealthPatternWorkoutDays } from '../../healthEvidence/healthContext/healthPatternWorkoutAggregate';
import { readSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import {
  isPatternWorkoutClock,
  readSelectedPatternWorkoutOperand,
} from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import { readProtectedPatternSnapshot } from './protectedPatternReadSnapshot';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternSleepEvidence } from './selectedPatternSleepNightReceipt';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const sleepMetrics = [
  'asleep-duration',
  'bedtime-clock',
  'wake-clock',
] as const;
const workoutMetrics = [
  'workout-active-minutes',
  'workout-elapsed-minutes',
  'workout-sessions',
  'workout-start-clock',
  'workout-end-clock',
] as const;
const nonComparable = { status: 'non-comparable' } as const;

function supportedOperands(plan: HealthPatternPlan) {
  const exact = healthPatternPlanFor(
    plan.exposure,
    plan.outcome,
    plan.alignment,
    plan.group,
  );
  if (!exact || exact.id !== plan.id) return;
  const following = exact.alignment === 'following_civil_day';
  const sameNight = exact.alignment === 'same_night';
  if (!following && !sameNight) return;
  const sleep = sleepMetrics.find(
    metric => metric === (following ? exact.exposure : exact.outcome),
  );
  const workout = workoutMetrics.find(
    metric => metric === (following ? exact.outcome : exact.exposure),
  );
  if (
    !sleep ||
    !workout ||
    (sameNight && workout === 'workout-sessions') ||
    (following &&
      isPatternWorkoutClock(workout) &&
      !supportsFollowingWorkoutClockSleepMetric(sleep))
  )
    return;
  return { sleep, workout, following, exact };
}

/** Register only these actual selected operand pairs with the existing feature
 * composer. The predicate declares code support, never owner authorization. */
export function canSelectPatternSleepWorkout(plan: HealthPatternPlan) {
  return supportedOperands(plan) !== undefined;
}

/** One existing protected owner, one transaction and one evidence registry.
 * Recommendation support maps exactly to this dispatcher. The read still
 * requires an explicit current selected question and cannot reroute providers. */
export function createSelectedPatternSleepWorkoutReader(
  database: SqlDatabase,
  owner: { isCurrent(): boolean; protectedDataAvailable(): Promise<boolean> },
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const operands = supportedOperands(plan);
    if (!operands) return nonComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (
      to - from > 57 * 86_400_000 ||
      scope.window.typedHeartRateCategory ||
      scope.window.doseHistory ||
      scope.window.dataAvailableThrough
    )
      return nonComparable;
    const days = healthContextDays(scope.window);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        // Compute the two comparable civil date sets before hydrating any
        // selected original records, all in the same protected read.
        const episodes = await readHealthPatternSleepEpisodes(
          tx,
          days,
          scope.window,
        );
        if (!current() || !episodes.length) return;
        const workouts = await readHealthPatternWorkoutDays(tx, days);
        if (!current() || !workouts.size) return;
        const wakeDates = new Set<string>();
        const workoutDates = new Set<string>();
        for (const episode of episodes) {
          const date = operands.following
            ? episode.wakeDate
            : episode.bedtimeDate;
          const day = workouts.get(date);
          if (
            day &&
            (!isPatternWorkoutClock(operands.workout) || !!day.clockBounds) &&
            (operands.following || day.latestEndKey < episode.onsetKey)
          ) {
            wakeDates.add(episode.wakeDate);
            workoutDates.add(date);
          }
        }
        if (wakeDates.size < operands.exact.minimumComparablePairs) return;
        const sleep = await readSelectedPatternSleepOperand(
          tx,
          scope,
          operands.sleep,
          wakeDates,
          signal,
        );
        if (!sleep || !current()) return;
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          operands.workout,
          workoutDates,
          signal,
        );
        if (!workout || !current()) return;
        return { sleep, workout };
      },
      patternScopedSelection(plan.id, scope.window, ['sleep', 'workout']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { sleep, workout } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [...sleep.records, ...workout.records],
      input,
    );
    if (!evidence) return nonComparable;
    const { registry } = evidence;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const sleepSeries = await projectSelectedPatternSleepEvidence({
      database,
      owner,
      scope,
      operand: sleep,
      evidence,
      snapshot,
    });
    const workoutSeries = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    if (!sleepSeries || !workoutSeries) return nonComparable;
    return {
      status: 'ready',
      registry,
      reproveSourceOwner: snapshot.reproveSourceOwner,
      reproveScope: snapshot.reproveScope,
      exposure: operands.following ? sleepSeries : workoutSeries,
      outcome: operands.following ? workoutSeries : sleepSeries,
    };
  };
}
