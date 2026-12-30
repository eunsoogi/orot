import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import { shiftDate } from '../../healthEvidence/healthContext/calendarDate';
import {
  healthPatternPlanById,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  bindSelectedPatternFamilies,
  supportsSelectedPatternFamily,
} from './selectedPatternFamilyDispatch';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import { buildSelectedPatternRegistry } from './selectedPatternObservationRegistry';
import type { SqlDatabase } from '@orot/storage';
import { readPatternScopedQuantity } from '../../healthEvidence/healthContext/readPatternScopedQuantity';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import type {
  HealthQuantitySeries,
  HealthPatternQuantitySelector,
} from '../../healthEvidence/healthContext/types';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternService';

const mass = { concept: 'body_mass', unit: 'kg' } as const;
const systolic = { concept: 'blood pressure systolic', unit: 'mmHg' } as const;
const diastolic = {
  concept: 'blood pressure diastolic',
  unit: 'mmHg',
} as const;
const samePoint = (
  a: HealthQuantitySeries['days'][number],
  b: HealthQuantitySeries['days'][number],
) =>
  a.samples === 1 &&
  b.samples === 1 &&
  a.firstAt === b.firstAt &&
  a.lastAt === b.lastAt;
const notComparable = { status: 'non-comparable' } as const;
const declined = { status: 'denied' } as const;

/** Limit visible eligibility to exact app-owned plans this selected reader runs. */
export function supportsSelectedHealthPatternPlan(
  plan: HealthPatternPlan,
): boolean {
  if (healthPatternPlanById(plan.id) !== plan) return false;
  if (supportsSelectedPatternFamily(plan)) return true;
  const pressure = (metric: HealthPatternPlan['exposure']) =>
    metric === 'systolic-pressure' || metric === 'diastolic-pressure';
  if (plan.alignment === 'following_civil_day')
    return plan.exposure === 'body-mass' && pressure(plan.outcome);
  if (plan.alignment !== 'same_civil_day') return false;
  return (
    (plan.exposure === 'body-mass' && pressure(plan.outcome)) ||
    (plan.outcome === 'body-mass' && pressure(plan.exposure))
  );
}

/** Bind an existing protected database owner without opening another connection.
 * Dispatches only registered pairs; BP companions establish paired identity
 * without becoming model evidence. */
export function createSelectedPatternQuantityReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  const familyReader = bindSelectedPatternFamilies(database, owner);
  return async (plan, scope, input) => {
    if (!supportsSelectedHealthPatternPlan(plan)) return notComparable;
    const exactReader = familyReader(plan);
    if (exactReader) return exactReader(plan, scope, input);
    const massFirst = plan.exposure === 'body-mass';
    const nextCivilDay = plan.alignment === 'following_civil_day';
    const metric = massFirst ? plan.outcome : plan.exposure;
    if (
      (!massFirst && plan.outcome !== 'body-mass') ||
      (!nextCivilDay && plan.alignment !== 'same_civil_day') ||
      (nextCivilDay && !massFirst) ||
      (metric !== 'systolic-pressure' && metric !== 'diastolic-pressure')
    )
      return notComparable;
    const useHigh = metric === 'systolic-pressure';
    const selectors: readonly HealthPatternQuantitySelector[] = [
      { ...mass, capture: true },
      useHigh ? { ...systolic, capture: true } : systolic,
      useHigh ? diastolic : { ...diastolic, capture: true },
    ];
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, _current, signal) => {
        const days = healthContextDays(scope.window).filter(
          day => !day.partial,
        );
        if (!days.length) return;
        return (
          await readPatternScopedQuantity(
            tx,
            days,
            signal,
            'pattern-point-measurements',
            scope.window.dataAvailableThrough,
            false,
            undefined,
            undefined,
            selectors,
          )
        ).series;
      },
      patternScopedSelection(plan.id, scope.window, ['quantity']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const series = snapshot.value;
    const find = (selector: HealthPatternQuantitySelector) => {
      const matches = series.filter(
        item =>
          item.concept === selector.concept && item.unit === selector.unit,
      );
      return matches.length === 1 ? matches[0] : undefined;
    };
    const body = find(mass),
      high = find(systolic),
      low = find(diastolic);
    if (!body || !high || !low || high.source !== low.source)
      return notComparable;
    const pressure = useHigh ? high : low;
    const companion = useHigh ? low : high;
    const support = new Map(companion.days.map(day => [day.date, day]));
    const weight = new Map(body.days.map(day => [day.date, day]));
    const matched = pressure.days.flatMap(point => {
      const paired = support.get(point.date),
        other = weight.get(
          nextCivilDay ? shiftDate(point.date, -1) : point.date,
        );
      return paired &&
        other?.samples === 1 &&
        other.selectedSingleRecord &&
        point.selectedSingleRecord &&
        samePoint(point, paired)
        ? [{ pressure: point, body: other }]
        : [];
    });
    if (matched.length < plan.minimumComparablePairs) return notComparable;
    const records = matched.flatMap(pair =>
      [pair.body, pair.pressure].map(day => ({
        kind: 'health_observation' as const,
        record: day.selectedSingleRecord!,
      })),
    );
    const evidence = await buildSelectedPatternRegistry(
      database,
      records,
      input,
    );
    if (!evidence || !(await snapshot.reproveScope(input.signal)))
      return declined;
    const { registry, references: ids } = evidence;
    function project(
      which: 'body' | 'pressure',
      projectedMetric: HealthPatternSeries['metric'],
      sourceKey: string,
      unit: HealthPatternSeries['unit'],
    ): HealthPatternSeries {
      return {
        scope,
        metric: projectedMetric,
        sourceKey,
        projection: HEALTH_PATTERN_PROJECTION[projectedMetric],
        unit,
        observations: matched.map(pair => {
          const row = pair[which];
          return {
            from: row.firstAt,
            through: row.lastAt,
            sourceKey,
            count: 1,
            value: row.latest,
            references: [ids.get(row.selectedSingleRecord!.id)!],
          };
        }),
      };
    }
    const massSeries = project('body', 'body-mass', body.source, 'kg');
    const pressureSeries = project('pressure', metric, pressure.source, 'mmHg');
    return {
      status: 'ready',
      registry,
      reproveSourceOwner: snapshot.reproveSourceOwner,
      reproveScope: snapshot.reproveScope,
      exposure: massFirst ? massSeries : pressureSeries,
      outcome: massFirst ? pressureSeries : massSeries,
    };
  };
}
