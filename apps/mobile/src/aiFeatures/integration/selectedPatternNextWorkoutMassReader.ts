import type { SqlDatabase } from '@orot/storage';
import {
  dateKey,
  shiftDate,
} from '../../healthEvidence/healthContext/calendarDate';
import { selectedNextWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternNextWorkoutMassCohorts';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import {
  selectedPatternStockWindow,
  readSelectedPatternMassSnapshot,
} from './selectedPatternStockSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import type { ProtectedPatternOwner } from './protectedPatternReadSnapshot';
import { projectSelectedPatternWorkoutMassEvidence } from './selectedPatternWorkoutMassEvidence';

const notComparable = { status: 'non-comparable' } as const;

/** Only an explicit current selected question may resolve workout/mass evidence.
 * The bounded app comparison uses one existing DB and one source registry. */
export function createSelectedPatternNextWorkoutMassReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const workoutMetric = selectedNextWorkoutMassMetric(plan);
    if (!workoutMetric) return notComparable;
    const { window } = scope;
    const validated = selectedPatternStockWindow(window, 92, true);
    if (!validated) return notComparable;
    const { formatter } = validated;
    const snapshot = await readSelectedPatternMassSnapshot(
      { database, owner, input, plan, scope, topics: ['quantity', 'workout'] },
      async (tx, current, signal, mass) => {
        const outcomeDates = new Set(
          mass.points.map(({ row }) => shiftDate(row.date, -1)),
        );
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          workoutMetric,
          outcomeDates,
          signal,
        );
        if (!workout || !current()) return;
        const nextDates = new Set(
          workout.days.map(day =>
            shiftDate(dateKey(formatter, Date.parse(day.from)), 1),
          ),
        );
        const aligned = mass.points.filter(({ row }) =>
          nextDates.has(row.date),
        );
        if (
          aligned.length !== workout.days.length ||
          aligned.length < plan.minimumComparablePairs
        )
          return;
        return { workout, mass: { ...mass, points: aligned } };
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    return projectSelectedPatternWorkoutMassEvidence(
      database,
      scope,
      input,
      snapshot,
    );
  };
}
