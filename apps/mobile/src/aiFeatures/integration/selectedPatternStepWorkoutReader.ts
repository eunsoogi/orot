import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import {
  pairStepWorkoutDays,
  stepWorkoutPlan,
} from '../../healthEvidence/healthContext/healthPatternStepWorkoutCohorts';
import { readHealthPatternWorkoutDays } from '../../healthEvidence/healthContext/healthPatternWorkoutAggregate';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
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

const declined = { status: 'denied' } as const;
const notComparable = { status: 'non-comparable' } as const;

/** An explicit existing comparison choice, not a free-form tool. Only paired
 * dates with complete day coverage are read with their protected IDs. */
export function createSelectedPatternStepWorkoutReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const selected = stepWorkoutPlan(plan);
    if (!selected) return notComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (
      to - from > 57 * 86_400_000 ||
      scope.window.dataAvailableThrough ||
      scope.window.typedHeartRateCategory ||
      scope.window.doseHistory
    )
      return notComparable;
    const days = healthContextDays(scope.window);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const grouped = await readHealthPatternStepMembership(tx, days);
        if (!grouped.size || !current()) return;
        const workouts = await readHealthPatternWorkoutDays(tx, days);
        if (!workouts.size || !current()) return;
        const pairs = pairStepWorkoutDays(
          grouped,
          workouts,
          selectedPatternMemberLimit(scope.window),
        );
        if (pairs.length < plan.minimumComparablePairs) return;
        const dates = new Set(pairs.map(({ date }) => date));
        const steps = await readSelectedPatternStepOperand(
          tx,
          scope,
          dates,
          signal,
        );
        if (!steps || !current()) return;
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          selected.metric,
          dates,
          signal,
        );
        if (
          !workout ||
          !current() ||
          steps.days.length !== dates.size ||
          workout.days.length !== dates.size
        )
          return;
        return { steps, workout };
      },
      patternScopedSelection(plan.id, scope.window, ['steps', 'workout']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { steps, workout } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [...steps.records, ...workout.records],
      input,
    );
    if (!evidence) return notComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return declined;
    const exposure = await projectSelectedPatternStepEvidence(
      database,
      steps,
      scope,
      evidence,
      snapshot,
    );
    const outcome = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    return exposure && outcome
      ? {
          status: 'ready',
          registry: evidence.registry,
          exposure,
          outcome,
          reproveScope: snapshot.reproveScope,
          reproveSourceOwner: snapshot.reproveSourceOwner,
        }
      : notComparable;
  };
}
