import type { SqlDatabase } from '@orot/storage';
import { dateKey } from '../../healthEvidence/healthContext/calendarDate';
import { selectedSleepMassMetric } from '../../healthEvidence/healthContext/healthPatternSleepMassCohorts';
import {
  projectSelectedPatternBodyMassOperand,
  readSelectedPatternBodyMassOperand,
} from '../../healthEvidence/healthContext/selectedPatternBodyMassOperand';
import { readSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import { projectSelectedPatternSleepEvidence } from './selectedPatternSleepNightReceipt';

const notComparable = { status: 'non-comparable' } as const;
const denied = { status: 'denied' } as const;

/** Only an explicit current selected question may resolve sleep/mass evidence.
 * The bounded app comparison uses one existing DB and one source registry. */
export function createSelectedPatternSleepMassReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const sleepMetric = selectedSleepMassMetric(plan);
    if (!sleepMetric) return notComparable;
    const { window } = scope;
    const { from, to, formatter } = validateHealthContextWindow(window);
    if (
      to - from > 92 * 86_400_000 ||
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
        const outcomeDates = new Set(mass.points.map(({ row }) => row.date));
        const sleep = await readSelectedPatternSleepOperand(
          tx,
          scope,
          sleepMetric,
          outcomeDates,
          input.signal,
        );
        if (!sleep || !current()) return;
        const wakeDates = new Set(
          sleep.episodes.map(episode =>
            dateKey(formatter, Date.parse(episode.through)),
          ),
        );
        const aligned = mass.points.filter(({ row }) =>
          wakeDates.has(row.date),
        );
        if (
          aligned.length !== sleep.episodes.length ||
          aligned.length < plan.minimumComparablePairs
        )
          return;
        return { sleep, mass: { ...mass, points: aligned } };
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { sleep, mass } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [
        ...sleep.records,
        ...mass.points.map(({ record }) => ({
          kind: 'health_observation' as const,
          record,
        })),
      ],
      input,
    );
    if (!evidence) return notComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return denied;
    const { registry, references } = evidence;
    const exposure = await projectSelectedPatternSleepEvidence({
      database,
      owner,
      scope,
      operand: sleep,
      evidence,
      snapshot,
    });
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
