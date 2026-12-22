import { compareTimestamps } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { shiftDate } from '../../healthEvidence/healthContext/calendarDate';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import { readHealthPatternWorkoutDays } from '../../healthEvidence/healthContext/healthPatternWorkoutAggregate';
import {
  matchFollowingObservedSteps,
  selectedWorkoutNextStepsMetric,
  selectedWorkoutSameStepsMetric,
} from '../../healthEvidence/healthContext/healthPatternWorkoutNextStepsCohorts';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import {
  isPatternWorkoutClock,
  readSelectedPatternWorkoutOperand,
} from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import { projectSelectedPatternStepEvidence } from './selectedPatternStepEvidence';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';

const nonComparable = { status: 'non-comparable' } as const;

/** Load only exact workout and aligned step contributors of a positively
 * paired plan, in the same existing protected read and registry. */
export function createSelectedPatternWorkoutNextStepsReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric =
      selectedWorkoutNextStepsMetric(plan) ??
      selectedWorkoutSameStepsMetric(plan);
    const sameDay = plan.alignment === 'same_civil_day';
    if (!metric) return nonComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (
      to - from > 57 * 86_400_000 ||
      scope.window.typedHeartRateCategory ||
      scope.window.doseHistory
    )
      return nonComparable;
    const days = healthContextDays(scope.window).filter(day => !day.partial);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        const cutoff = scope.window.dataAvailableThrough;
        if (!days.length) return;
        const projected = await readHealthPatternWorkoutDays(tx, days, cutoff);
        if (!current() || !projected.size) return;
        const observed = await readHealthPatternStepMembership(
          tx,
          days,
          cutoff,
        );
        if (!current()) return;
        const pairs = matchFollowingObservedSteps(
          projected,
          observed,
          sameDay ? 0 : 1,
        ).filter(
          pair => !isPatternWorkoutClock(metric) || pair.workout.clockBounds,
        );
        if (pairs.length < plan.minimumComparablePairs) return;
        const stepDates = new Set(pairs.map(pair => pair.stepDate));
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          metric,
          new Set(pairs.map(pair => pair.workoutDate)),
          input.signal,
        );
        if (!workout || !current() || workout.days.length !== pairs.length)
          return;
        const provenStepDates = new Set(
          workout.days.flatMap(row => {
            const day = days.find(
              candidate =>
                compareTimestamps(row.from, candidate.fromInclusive) >= 0 &&
                compareTimestamps(row.through, candidate.toExclusive) < 0,
            );
            const next = day && (sameDay ? day.date : shiftDate(day.date, 1));
            return next && stepDates.has(next) ? [next] : [];
          }),
        );
        if (provenStepDates.size !== stepDates.size) return;
        const steps = await readSelectedPatternStepOperand(
          tx,
          scope,
          provenStepDates,
          input.signal,
        );
        if (
          !steps ||
          !current() ||
          steps.days.length !== provenStepDates.size ||
          steps.days.some(day => !provenStepDates.has(day.date))
        )
          return;
        return { workout, steps };
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { workout, steps } = snapshot.value;
    const evidence = buildSelectedPatternRegistry(
      database,
      [...workout.records, ...steps.records],
      input.signal,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const exposure = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    const outcome = projectSelectedPatternStepEvidence(
      database,
      steps,
      scope,
      evidence.registry,
      evidence.references,
      snapshot,
    );
    if (!exposure || !outcome) return nonComparable;
    return {
      status: 'ready',
      registry: evidence.registry,
      exposure,
      outcome,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
