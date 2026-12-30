import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { readPatternScopedQuantity } from '../../healthEvidence/healthContext/readPatternScopedQuantity';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  nextDayPatternMassPoints,
  selectedStepsMassAlignment,
  stepsDateForMeasuredMass,
} from '../../healthEvidence/healthContext/healthPatternStepsMassCohort';
import { readSelectedPatternStepOperand } from '../../healthEvidence/healthContext/selectedPatternStepOperand';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import { projectSelectedPatternStepEvidence } from './selectedPatternStepEvidence';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import {
  type ProtectedPatternOwner,
  readProtectedPatternSnapshot,
} from './protectedPatternReadSnapshot';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternService';

const nonComparable = { status: 'non-comparable' } as const;

/** Same existing source and scope owner as selected BP. No Steps tool is
 * exposed to free-form model input, and the recommendation does not load packets. */
export function createSelectedPatternStepMassReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const alignment = selectedStepsMassAlignment(plan);
    if (!alignment) return nonComparable;
    const next = alignment === 'following_civil_day';
    if (next) {
      const { from, to } = validateHealthContextWindow(scope.window);
      if (
        to - from > 57 * 86_400_000 ||
        scope.window.doseHistory ||
        scope.window.typedHeartRateCategory
      )
        return nonComparable;
    }
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const days = healthContextDays(scope.window).filter(
          day => !day.partial,
        );
        if (!days.length) return;
        const { series: measured, truncated } = await readPatternScopedQuantity(
          tx,
          days,
          signal,
          'pattern-point-measurements',
          scope.window.dataAvailableThrough,
          false,
          undefined,
          undefined,
          [{ concept: 'body_mass', unit: 'kg', capture: true }],
        );
        if (measured.length !== 1 || !current() || (next && truncated)) return;
        const mass = next
          ? nextDayPatternMassPoints(measured, days)
          : { source: measured[0]!.source, points: measured[0]!.days };
        if (!mass) return;
        const { source } = mass;
        const weights = mass.points.filter(
          row => row.samples === 1 && row.selectedSingleRecord,
        );
        const stepDate = (date: string) =>
          stepsDateForMeasuredMass(alignment, date);
        const dates = new Set(weights.map(row => stepDate(row.date)));
        const steps = await readSelectedPatternStepOperand(
          tx,
          scope,
          dates,
          signal,
        );
        if (
          !steps ||
          !current() ||
          steps.days.length < plan.minimumComparablePairs
        )
          return;
        const memberDates = new Set(steps.days.map(day => day.date));
        const aligned = weights.filter(({ date }) =>
          memberDates.has(stepDate(date)),
        );
        return { steps, aligned, source };
      },
      patternScopedSelection(plan.id, scope.window, ['quantity', 'steps']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { steps, aligned, source } = snapshot.value;
    const sourceEvidence = await buildSelectedPatternRegistry(
      database,
      [
        ...steps.records,
        ...aligned.map(row => ({
          kind: 'health_observation' as const,
          record: row.selectedSingleRecord!,
        })),
      ],
      input,
    );
    if (!sourceEvidence) return nonComparable;
    if (
      next &&
      (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
    )
      return { status: 'denied' };
    const { registry, references } = sourceEvidence;
    const aliases = await projectSelectedPatternStepEvidence(
      database,
      steps,
      scope,
      sourceEvidence,
      snapshot,
    );
    if (!aliases) return nonComparable;
    const outcome: HealthPatternSeries = {
      scope,
      metric: 'body-mass',
      projection: HEALTH_PATTERN_PROJECTION['body-mass'],
      sourceKey: source,
      unit: 'kg',
      observations: aligned.map(row => ({
        from: row.firstAt,
        through: row.lastAt,
        sourceKey: source,
        count: 1,
        value: row.latest,
        references: [references.get(row.selectedSingleRecord!.id)!],
      })),
    };
    return {
      status: 'ready',
      registry,
      exposure: aliases,
      outcome,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
