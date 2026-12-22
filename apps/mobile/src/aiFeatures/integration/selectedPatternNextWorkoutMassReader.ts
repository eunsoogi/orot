import type { SqlDatabase } from '@orot/storage';
import {
  dateKey,
  shiftDate,
} from '../../healthEvidence/healthContext/calendarDate';
import { selectedNextWorkoutMassMetric } from '../../healthEvidence/healthContext/healthPatternNextWorkoutMassCohorts';
import {
  projectSelectedPatternBodyMassOperand,
  readSelectedPatternBodyMassOperand,
} from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
import { readSelectedPatternWorkoutOperand } from '../../healthEvidence/healthContext/selectedPatternWorkoutOperand';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternWorkoutEvidence } from './selectedPatternWorkoutEvidence';

const notComparable = { status: 'non-comparable' } as const;
const denied = { status: 'denied' } as const;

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
    const { from, to, formatter } = validateHealthContextWindow(window);
    if (
      to - from > 92 * 86_400_000 ||
      window.dataAvailableThrough ||
      window.typedHeartRateCategory ||
      window.doseHistory
    )
      return notComparable;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        const mass = await readSelectedPatternBodyMassOperand(
          tx,
          scope,
          input.signal,
        );
        if (!mass || !current()) return;
        const outcomeDates = new Set(
          mass.points.map(({ row }) => shiftDate(row.date, -1)),
        );
        const workout = await readSelectedPatternWorkoutOperand(
          tx,
          scope,
          workoutMetric,
          outcomeDates,
          input.signal,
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
    if (!evidence) return notComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return denied;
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
    if (!exposure || !outcome) return notComparable;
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
