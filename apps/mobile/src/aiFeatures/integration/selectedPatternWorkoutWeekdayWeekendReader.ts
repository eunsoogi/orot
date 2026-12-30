import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { selectedPatternMemberLimit } from '../../healthEvidence/healthContext/healthPatternMemberLimit';
import { dateKey } from '../../healthEvidence/healthContext/calendarDate';
import {
  selectedWeekdayWeekendWorkoutMetric,
  workoutWeekdayWeekendAvailability,
} from '../../healthEvidence/healthContext/healthPatternWorkoutWeekdayWeekend';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { selectedPatternStockWindow } from './selectedPatternStockSnapshot';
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
    const validated = selectedPatternStockWindow(window, 92, true);
    if (!validated) return nonComparable;
    const { formatter } = validated;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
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
          signal,
        );
        return current() ? workout : undefined;
      },
      patternScopedSelection(plan.id, scope.window, ['workout']),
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
    const evidence = await buildSelectedPatternRegistry(
      database,
      workout.records,
      input,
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
