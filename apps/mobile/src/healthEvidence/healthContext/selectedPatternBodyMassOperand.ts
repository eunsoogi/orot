import type { EvidenceReference } from '@orot/agent-runtime';
import { compareTimestamps, type HealthObservation } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import {
  HEALTH_PATTERN_PROJECTION,
  type HealthPatternSeries,
} from './healthPatternPairing';
import { readPatternScopedQuantity } from './readPatternScopedQuantity';
import type { HealthQuantityDay } from './types';
import { healthContextDays } from './window';

type Scope = HealthPatternSeries['scope'];
type BodyMassOperand = Readonly<{
  scope: Scope;
  sourceKey: string;
  points: readonly Readonly<{
    row: HealthQuantityDay;
    record: HealthObservation;
  }>[];
}>;
export const patternBodyMassSelector = {
  concept: 'body_mass',
  unit: 'kg',
} as const;

/** One actual positive exact point on a complete civil day, from one
 * unambiguous weight series. An aggregate or missing point is not evidence. */
export async function readSelectedPatternBodyMassOperand(
  tx: SqlExecutor,
  scope: Scope,
  signal: AbortSignal,
): Promise<BodyMassOperand | undefined> {
  const wholeDays = healthContextDays(scope.window).filter(day => !day.partial);
  if (!wholeDays.length || wholeDays.length > 92 || signal.aborted) return;
  const measured = await readPatternScopedQuantity(
    tx,
    wholeDays,
    signal,
    'pattern-point-measurements',
    scope.window.dataAvailableThrough,
    false,
    undefined,
    undefined,
    [{ ...patternBodyMassSelector, capture: true }],
  );
  if (measured.truncated || measured.series.length !== 1 || signal.aborted)
    return;
  const [mass] = measured.series;
  if (
    !mass ||
    mass.concept !== patternBodyMassSelector.concept ||
    mass.unit !== patternBodyMassSelector.unit ||
    !mass.source.split(':').every(Boolean)
  )
    return;
  const dates = new Map(wholeDays.map(day => [day.date, day]));
  const points = mass.days.flatMap(row => {
    const day = dates.get(row.date);
    const record = row.selectedSingleRecord;
    return day &&
      record &&
      row.samples === 1 &&
      row.firstAt === row.lastAt &&
      Number.isFinite(row.latest) &&
      row.latest > 0 &&
      compareTimestamps(row.firstAt, day.fromInclusive) >= 0 &&
      compareTimestamps(row.firstAt, day.toExclusive) < 0
      ? [{ row, record }]
      : [];
  });
  if (new Set(points.map(point => point.row.date)).size !== points.length)
    return;
  return { scope, points, sourceKey: mass.source };
}

/** Pair selection may narrow this operand's exact points, but cannot create
 * references or use them outside that same immutable comparison scope. */
export function projectSelectedPatternBodyMassOperand(
  operand: BodyMassOperand,
  scope: Scope,
  references: ReadonlyMap<string, EvidenceReference>,
): HealthPatternSeries | undefined {
  if (operand.scope !== scope) return;
  const { sourceKey } = operand;
  const observations: HealthPatternSeries['observations'][number][] = [];
  for (const { row, record } of operand.points) {
    const reference = references.get(record.id);
    if (!reference) return;
    observations.push({
      from: row.firstAt,
      through: row.lastAt,
      sourceKey,
      count: 1,
      value: row.latest,
      references: [reference],
    });
  }
  return {
    scope,
    metric: 'body-mass',
    projection: HEALTH_PATTERN_PROJECTION['body-mass'],
    sourceKey,
    unit: 'kg',
    observations,
  };
}
