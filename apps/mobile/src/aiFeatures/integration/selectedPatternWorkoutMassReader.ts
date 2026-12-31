import { compareTimestamps } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { selectedWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternWorkoutMassCohorts';
import { readSelectedPatternBodyMassOperand } from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import type { ProtectedPatternOwner } from './protectedPatternReadSnapshot';
import { readSelectedPatternWholeDaySnapshot } from './selectedPatternStockSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import { projectSelectedPatternWorkoutMassEvidence } from './selectedPatternWorkoutMassEvidence';

const nonComparable = { status: 'non-comparable' } as const;

/** Use the same retained owner and transaction for the two selected operands.
 * Only accepted workout originals and a single measured kg record per matched
 * civil day enter eligibility for the common evidence registry. */
export function createSelectedPatternWorkoutMassReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = selectedWorkoutMassMetric(plan);
    if (!metric) return nonComparable;
    const snapshot = await readSelectedPatternWholeDaySnapshot(
      { database, owner, input, plan, scope, topics: ['quantity', 'workout'] },
      async (tx, current, signal, days) => {
        const mass = await readSelectedPatternBodyMassOperand(
          tx,
          scope,
          signal,
        );
        if (
          !mass ||
          !current() ||
          mass.points.length < plan.minimumComparablePairs
        )
          return;
        const dates = new Set(mass.points.map(({ row }) => row.date));
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          metric,
          dates,
          signal,
        );
        if (!workout || !current()) return;
        const matchedDates = new Set(
          workout.days.flatMap(row => {
            const date = days.find(
              day =>
                compareTimestamps(row.from, day.fromInclusive) >= 0 &&
                compareTimestamps(row.through, day.toExclusive) < 0,
            )?.date;
            return date && dates.has(date) ? [date] : [];
          }),
        );
        if (
          matchedDates.size !== workout.days.length ||
          matchedDates.size < plan.minimumComparablePairs
        )
          return;
        return {
          workout,
          mass: {
            ...mass,
            points: mass.points.filter(({ row }) => matchedDates.has(row.date)),
          },
        };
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
