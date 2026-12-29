import {
  localQueryTimestampKey,
  type SqlExecutor,
  type SqlValue,
} from '@orot/storage';
import { healthContextCalendarParameter } from './calendarSql';
import {
  healthQuantityDailySql,
  type HealthQuantityFamily,
} from './quantityDailySql';
import { bindHealthPatternPoints } from './healthPatternPointFilter';
import type { HealthContextDay, HealthPatternQuantitySelector } from './types';
import { readScopedObservationMembers } from './readScopedObservationMembers';

type Input = Readonly<{
  days: readonly HealthContextDay[];
  family: HealthQuantityFamily;
  dataAvailableThrough?: string;
  indexedLatest?: boolean;
  calendarTimestampKeys?: string;
  selectedPoints?: readonly HealthPatternQuantitySelector[];
  signal: AbortSignal;
  groupKey: string;
}>;

/** Use the canonical raw observations CTE, never a separately guessed time or
 * concept predicate. The caller's ordinary stored-day/selected aggregate and
 * this positive member proof run on the same protected transaction. Even
 * companions not carried into the model's cited rows enter local membership. */
export async function readScopedQuantityMembers(tx: SqlExecutor, input: Input) {
  const {
    days,
    family,
    dataAvailableThrough,
    indexedLatest = false,
    calendarTimestampKeys,
    selectedPoints,
    signal,
    groupKey,
  } = input;
  if (!days.length || signal.aborted) return;
  const from = localQueryTimestampKey(days[0]!.fromInclusive);
  const to = localQueryTimestampKey(days[days.length - 1]!.toExclusive);
  const cutoff = dataAvailableThrough
    ? localQueryTimestampKey(dataAvailableThrough)
    : undefined;
  const parameters: SqlValue[] = [
    calendarTimestampKeys ?? healthContextCalendarParameter(days),
    from,
    to,
  ];
  if (cutoff !== undefined) parameters.push(cutoff);
  const pointParameter = selectedPoints
    ? bindHealthPatternPoints(selectedPoints, parameters)
    : undefined;
  const ctes = healthQuantityDailySql(
    family,
    cutoff !== undefined,
    indexedLatest,
    undefined,
    'raw',
    pointParameter,
  );
  return readScopedObservationMembers(
    tx,
    `SELECT * FROM (WITH ${ctes}
      SELECT r.id, r.effective_at, r.recorded_at, r.ingested_at, r.payload_json
      FROM observations o JOIN health_observations r ON r.id = o.id)
      ORDER BY id`,
    parameters,
    signal,
    groupKey,
  );
}
