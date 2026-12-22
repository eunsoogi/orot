import { compareTimestamps } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { selectedWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternWorkoutMassCohorts';
import {
  projectSelectedPatternBodyMassOperand,
  readSelectedPatternBodyMassOperand,
} from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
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
        if (!days.length) return;
        const mass = await readSelectedPatternBodyMassOperand(
          tx,
          scope,
          input.signal,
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
          input.signal,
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

    const { workout, mass } = snapshot.value;
    const evidence = buildSelectedPatternRegistry(
      database,
      [
        ...workout.records,
        ...mass.points.map(({ record }) => ({
          kind: 'health_observation' as const,
          record,
        })),
      ],
      input.signal,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const { registry, references } = evidence;
    const exposure = projectSelectedPatternWorkoutEvidence(
      database,
      workout,
      scope,
      evidence,
      snapshot,
    );
    const outcome = projectSelectedPatternBodyMassOperand(
      mass,
      scope,
      references,
    );
    if (!exposure || !outcome) return nonComparable;
    return {
      status: 'ready',
      registry,
      exposure,
      outcome,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
