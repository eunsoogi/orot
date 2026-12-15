import type { SqlDatabase } from '@orot/storage';
import { readHealthPatternStepMembership } from '../../healthEvidence/healthContext/healthPatternStepAggregate';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import {
  selectedStepsPressureMetric,
  stepDateForPressureDay,
} from '../../healthEvidence/healthContext/healthPatternStepsPressureCohort';
import {
  pairedPatternPressure,
  pressureSelectors,
} from '../../healthEvidence/healthContext/healthPatternPairedPressure';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import { readHealthQuantityContext } from '../../healthEvidence/healthContext/quantityQuery';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { projectSelectedPatternStepEvidence } from './selectedPatternStepEvidence';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;

export function createSelectedPatternStepsPressureReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = selectedStepsPressureMetric(plan);
    if (
      !metric ||
      scope.window.doseHistory ||
      scope.window.typedHeartRateCategory
    )
      return nonComparable;
    const { from, to } = validateHealthContextWindow(scope.window);
    if (to - from > 57 * 86_400_000) return nonComparable;
    const days = healthContextDays(scope.window).filter(day => !day.partial);
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current) => {
        const membership = await readHealthPatternStepMembership(
          tx,
          days,
          scope.window.dataAvailableThrough,
        );
        if (!current() || !membership.size) return;
        const selectedStepDate = (pressureDate: string) =>
          stepDateForPressureDay(plan.alignment, pressureDate);
        const admittedDays = days.filter(day =>
          membership.has(selectedStepDate(day.date)),
        );
        if (!admittedDays.length) return;
        const { series, truncated } = await readHealthQuantityContext(
          tx,
          admittedDays,
          input.signal,
          'pattern-point-measurements',
          scope.window.dataAvailableThrough,
          false,
          undefined,
          undefined,
          [
            {
              ...pressureSelectors['systolic-pressure'],
              ...(metric === 'systolic-pressure'
                ? { capture: true as const }
                : {}),
            },
            {
              ...pressureSelectors['diastolic-pressure'],
              ...(metric === 'diastolic-pressure'
                ? { capture: true as const }
                : {}),
            },
          ],
        );
        if (!current() || truncated) return;
        const pressure = pairedPatternPressure(series, metric);
        if (!pressure) return;
        const points = pressure.points.flatMap(point =>
          point.selectedSingleRecord
            ? [{ ...point, record: point.selectedSingleRecord }]
            : [],
        );
        if (points.length < plan.minimumComparablePairs) return;
        const steps = await readSelectedPatternStepOperand(
          tx,
          scope,
          new Set(points.map(point => selectedStepDate(point.date))),
          input.signal,
        );
        if (!steps || !current() || steps.days.length !== points.length) return;
        return { steps, pressure, points };
      },
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { steps, pressure, points } = snapshot.value;
    const evidence = buildSelectedPatternRegistry(
      database,
      [
        ...steps.records,
        ...points.map(({ record }) => ({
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
    const exposure = projectSelectedPatternStepEvidence(
      database,
      steps,
      scope,
      registry,
      references,
      snapshot,
    );
    if (!exposure) return nonComparable;
    const outcome: HealthPatternSeries = {
      scope,
      metric,
      unit: 'mmHg',
      sourceKey: pressure.source,
      projection: HEALTH_PATTERN_PROJECTION[metric],
      observations: points.map(point => ({
        from: point.firstAt,
        through: point.lastAt,
        count: 1,
        value: point.latest,
        sourceKey: pressure.source,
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
