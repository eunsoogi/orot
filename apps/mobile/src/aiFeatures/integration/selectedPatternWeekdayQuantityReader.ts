import { patternScopedSelection } from '../../healthEvidence/healthContext/scopedPatternMembership';
import type { SqlDatabase } from '@orot/storage';
import { weekdayWeekendAvailability } from '../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from '../../healthEvidence/healthContext/healthPatternPairing';
import {
  weekdayQuantityMetric,
  weekdayQuantityPoints,
  weekdayQuantitySelectors,
} from '../../healthEvidence/healthContext/healthPatternWeekdayQuantity';
import { readPatternScopedQuantity } from '../../healthEvidence/healthContext/readPatternScopedQuantity';
import {
  healthContextDays,
  validateHealthContextWindow,
} from '../../healthEvidence/healthContext/window';
import {
  readProtectedPatternSnapshot,
  type ProtectedPatternOwner,
} from './protectedPatternReadSnapshot';
import {
  buildSelectedPatternRegistry,
  measuredRecords,
} from './selectedPatternObservationRegistry';
import type { HealthPatternQuestionOwner } from './selectedHealthPatternTypes';

const nonComparable = { status: 'non-comparable' } as const;

/** The calendar contrast uses the same recorded metric on both sides.
 * Companion BP evidence verifies measurement identity, never a second claim. */
export function createSelectedPatternWeekdayQuantityReader(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
): HealthPatternQuestionOwner['readSelectedSeries'] {
  return async (plan, scope, input) => {
    const metric = weekdayQuantityMetric(plan);
    const window = scope.window;
    if (!metric || window.typedHeartRateCategory || window.doseHistory)
      return nonComparable;
    const { from, to } = validateHealthContextWindow(window);
    if (to - from > 57 * 86_400_000) return nonComparable;
    const days = healthContextDays(window).filter(day => !day.partial);
    if (!days.length) return nonComparable;
    const snapshot = await readProtectedPatternSnapshot(
      database,
      owner,
      input,
      async (tx, current, signal) => {
        const read = await readPatternScopedQuantity(
          tx,
          days,
          signal,
          'pattern-point-measurements',
          window.dataAvailableThrough,
          false,
          undefined,
          undefined,
          weekdayQuantitySelectors(metric),
        );
        if (!current() || read.truncated) return;
        const admitted = weekdayQuantityPoints(days, read.series, metric);
        if (
          !admitted ||
          !weekdayWeekendAvailability(
            metric,
            admitted.points.map(point => point.date),
            candidate => candidate === plan,
          ).length
        )
          return;
        const points = admitted.points.flatMap(point =>
          point.selectedSingleRecord
            ? [{ point, record: point.selectedSingleRecord }]
            : [],
        );
        return points.length === admitted.points.length
          ? { points, source: admitted.source }
          : undefined;
      },
      patternScopedSelection(plan.id, scope.window, ['quantity']),
    );
    if (snapshot.status !== 'ready') return snapshot;
    const { points, source } = snapshot.value;
    const evidence = await buildSelectedPatternRegistry(
      database,
      measuredRecords(points),
      input,
    );
    if (!evidence) return nonComparable;
    if (!(await snapshot.reproveScope(input.signal)) || !input.isCurrent())
      return { status: 'denied' };
    const { registry, references } = evidence;
    const series: HealthPatternSeries = {
      scope,
      metric,
      projection: HEALTH_PATTERN_PROJECTION[metric],
      sourceKey: source,
      unit: metric === 'body-mass' ? 'kg' : 'mmHg',
      observations: points.map(({ point, record }) => ({
        from: point.firstAt,
        through: point.lastAt,
        count: 1,
        value: point.latest,
        sourceKey: source,
        references: [references.get(record.id)!],
      })),
    };
    return {
      status: 'ready',
      registry,
      exposure: series,
      outcome: series,
      reproveScope: snapshot.reproveScope,
      reproveSourceOwner: snapshot.reproveSourceOwner,
    };
  };
}
