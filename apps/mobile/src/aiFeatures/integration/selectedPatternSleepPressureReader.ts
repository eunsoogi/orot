import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { sleepPressureOperands } from '../../healthEvidence/healthContext/healthPatternSleepPressureCohorts';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import {
  pairedPatternPressure,
  pressureSelectors,
} from '../../healthEvidence/healthContext/healthPatternPairedPressure';
import { readSelectedPatternSleepOperand } from '../../healthEvidence/healthContext/selectedPatternSleepOperand';
import { readPatternScopedQuantity } from '../../healthEvidence/healthContext/readPatternScopedQuantity';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import {
  type ProtectedPatternOwner,
  readProtectedPatternSnapshot,
} from './protectedPatternReadSnapshot';
import {
  buildSelectedPatternRegistry,
  measuredRecords,
} from './selectedPatternObservationRegistry';
import { projectSelectedPatternSleepEvidence } from './selectedPatternSleepNightReceipt';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

export const canSelectPatternSleepPressure = (
  plan: Parameters<typeof sleepPressureOperands>[0],
) => sleepPressureOperands(plan) !== undefined;

const nonComparable = { status: 'non-comparable' } as const;

/** Selection-only: authorize the exact sleep and verified BP cohorts, without
 * capturing the companion pressure or other metrics as model evidence. */
export function createSelectedPatternSleepPressureReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const operands = sleepPressureOperands(plan);
    if (
      !operands ||
      scope.window.typedHeartRateCategory ||
      scope.window.doseHistory ||
      scope.window.dataAvailableThrough
    )
      return nonComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (to - from > 57 * 86_400_000) return nonComparable;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const days = healthContextDays(scope.window);
        const episodes = await readHealthPatternSleepEpisodes(
          tx,
          days,
          scope.window,
        );
        if (!current() || !episodes.length) return;
        const waking = new Set(episodes.map(row => row.wakeDate));
        const admitted = days.filter(
          day => !day.partial && waking.has(day.date),
        );
        if (!admitted.length) return;
        const { series, truncated } = await readPatternScopedQuantity(
          tx,
          admitted,
          signal,
          'pattern-point-measurements',
          undefined,
          false,
          undefined,
          undefined,
          [
            {
              ...pressureSelectors['systolic-pressure'],
              ...(operands.pressure === 'systolic-pressure'
                ? { capture: true as const }
                : {}),
            },
            {
              ...pressureSelectors['diastolic-pressure'],
              ...(operands.pressure === 'diastolic-pressure'
                ? { capture: true as const }
                : {}),
            },
          ],
        );
        if (!current() || truncated) return;
        const pressure = pairedPatternPressure(series, operands.pressure);
        if (!pressure) return;
        const points = pressure.points.flatMap(point =>
          point.selectedSingleRecord
            ? [{ ...point, record: point.selectedSingleRecord }]
            : [],
        );
        if (points.length < plan.minimumComparablePairs) return;
        const sleep = await readSelectedPatternSleepOperand(
          tx,
          scope,
          operands.sleep,
          new Set(points.map(point => point.date)),
          signal,
        );
        if (!sleep || !current()) return;
        return { sleep, pressure, points };
      },
      patternScopedSelection(plan.id, scope.window, ['quantity', 'sleep']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { sleep, pressure, points } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      [...sleep.records, ...measuredRecords(points)],
      input,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const { registry, references } = evidence;
    const exposure = await projectSelectedPatternSleepEvidence({
      database,
      owner,
      scope,
      operand: sleep,
      evidence,
      snapshot,
    });
    if (!exposure) return nonComparable;
    const outcome: HealthPatternSeries = {
      scope,
      metric: operands.pressure,
      projection: HEALTH_PATTERN_PROJECTION[operands.pressure],
      unit: 'mmHg',
      sourceKey: pressure.source,
      observations: points.map(point => ({
        from: point.firstAt,
        through: point.lastAt,
        sourceKey: pressure.source,
        count: 1,
        value: point.latest,
        references: [references.get(point.record.id)!],
      })),
    };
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
