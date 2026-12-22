import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { dateKey } from '../../healthEvidence/healthContext/calendarDate';
import {
  selectedWeekdayWeekendWorkoutMetric,
  workoutWeekdayWeekendAvailability,
} from '../../healthEvidence/healthContext/healthPatternWorkoutWeekdayWeekend';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';

const nonComparable = { status: 'non-comparable' } as const;
const denied = { status: 'denied' } as const;

export function createSelectedPatternWorkoutWeekdayWeekendReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = selectedWeekdayWeekendWorkoutMetric(plan);
    if (!metric) return nonComparable;
    const { window } = scope;
    const { from, to, formatter } = validateHealthContextWindow(window);
    if (
      to - from > 92 * 86_400_000 ||
      window.dataAvailableThrough ||
      window.typedHeartRateCategory ||
      window.doseHistory
    )
      return nonComparable;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        const complete = new Set(
          healthContextDays(window)
            .filter(day => !day.partial)
            .map(day => day.date),
        );
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          metric,
          complete,
          input.signal,
        );
        return current() ? workout : undefined;
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const workout = snapshot.value;
    const dated = new Map(
      workout.days.map(day => [
        dateKey(formatter, Date.parse(day.from)),
        day.aggregate,
      ]),
    );
    if (
      dated.size !== workout.days.length ||
      !workoutWeekdayWeekendAvailability(
        dated,
        candidate => candidate === plan,
        selectedPatternMemberLimit(window),
      ).length
    )
      return nonComparable;
    const evidence = buildSelectedPatternRegistry(
      database,
      workout.records,
      input.signal,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return denied;
    const series = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    if (!series) return nonComparable;
    return {
      status: 'ready',
      registry: evidence.registry,
      exposure: series,
      outcome: series,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
