import { captureObservationMembers } from '../overviewObservationMembers';
import { healthObservationDays } from './healthContextCoveringIndexes';
import { healthContextCalendarParameter } from './calendarSql';
import {
  isIncompleteQuantityDayCatalog,
  quantityDayCatalogParameter,
} from './quantityDaySchema';
import { localQueryTimestampKey } from '@orot/storage';
import {
  bindHealthPatternPoints,
  healthPatternPointEvidence,
  selectedPatternSingleRecord,
} from './healthPatternPointFilter';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import {
  healthQuantityDailySql,
  type HealthQuantityFamily,
} from './quantityDailySql';
import type {
  HealthContextDay,
  HealthPatternQuantitySelector,
  HealthQuantityDay,
  HealthQuantitySeries,
} from './types';

/** Seek each bound, nonoverlapping local-day interval using the exact timestamp index.
 * This avoids sorting every observation together with calendar boundary events.
 * healthContextDays owns timezone/DST and clipped half-open boundaries; no samples
 * or days are capped. Keep newest-first aggregation order for floating-point
 * totals. The earliest row uses the same timestamp and binary ID ordering.
 * Sensor ranking changes result order, never inclusion. Completed local days
 * whose stored totals are proven equal for this request replace only their own
 * raw daily rows; every other day is still calculated from raw rows here.
 */
// A complete raw quantity read does not cap sensor series. Consumers that
// compare other local reports can share this exact no-limit invariant.
export const rawHealthQuantityTruncated = false as const;

export async function readHealthQuantityContext(
  executor: SqlExecutor,
  days: readonly HealthContextDay[],
  signal?: AbortSignal,
  family: HealthQuantityFamily = 'all',
  dataAvailableThrough?: string,
  indexedLatest = false,
  calendarTimestampKeys?: string,
  mode?: 'overviewCharts' | 'overview-display' | { readonly timeZone: string },
  selectedPoints?: readonly HealthPatternQuantitySelector[],
): Promise<{ series: readonly HealthQuantitySeries[]; truncated: boolean }> {
  if (!days.length) throw new RangeError('Invalid health context days.');
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const from = localQueryTimestampKey(days[0]!.fromInclusive);
  const to = localQueryTimestampKey(days[days.length - 1]!.toExclusive);
  const cutoff = dataAvailableThrough
    ? localQueryTimestampKey(dataAvailableThrough)
    : undefined;
  const stored =
    typeof mode === 'object' &&
    !indexedLatest &&
    family !== 'ordinary-heart-rate' &&
    family !== 'pattern-point-measurements';
  if (selectedPoints && (indexedLatest || mode))
    throw new Error(
      'Selected pattern points require the exact unpooled evidence path.',
    );
  const parameters: SqlValue[] = [
    calendarTimestampKeys ?? healthContextCalendarParameter(days),
    from,
    to,
  ];
  if (cutoff !== undefined || stored) parameters.push(cutoff ?? null);
  if (stored) {
    // The window clips only its two edge days. Keep the original calendar
    // binding shared with heart-rate overlap, even for clipped edges.
    const first = days[0]!;
    const last = days[days.length - 1]!;
    parameters.push(
      mode.timeZone,
      first.partial ? first.date : null,
      last.partial ? last.date : null,
      quantityDayCatalogParameter,
    );
  }
  const selectedParameter = selectedPoints
    ? bindHealthPatternPoints(selectedPoints, parameters)
    : undefined;
  const dailyCtes = healthQuantityDailySql(
    family,
    cutoff !== undefined,
    indexedLatest,
    typeof mode === 'string' ? mode : undefined,
    stored ? 'read' : 'raw',
    selectedParameter,
    // Another caller's plan stays as it is; the cold first display reads this.
    mode === 'overview-display'
      ? await healthObservationDays(executor)
      : undefined,
  );
  const firstAt = stored
    ? 'd.first_at'
    : `substr(d.first_row, instr(d.first_row, '"') + 1)`;
  // The timestamp terminator and hex ID retain binary tie order. The quote
  // sorts before Hex digits so a prefix ID comes before its longer neighbor.
  const selectedPayload =
    selectedParameter === undefined
      ? ''
      : `\n        CASE WHEN ${healthPatternPointEvidence(selectedParameter)} THEN (SELECT payload_json FROM health_observations r2 WHERE r2.id = d.record_id) END AS selected_payload,`;
  const sql = `SELECT * FROM (
      WITH ${dailyCtes}, sensor_counts AS (
        SELECT concept, unit, sensor, sum(samples) AS n,
          row_number() OVER (PARTITION BY concept, unit ORDER BY sum(samples) DESC, sensor) AS preference
        FROM daily GROUP BY concept, unit, sensor
      ), selected AS (
        SELECT concept, unit, sensor, row_number() OVER (ORDER BY preference, CASE concept
          WHEN 'blood pressure systolic' THEN 0 WHEN 'blood pressure diastolic' THEN 1
          WHEN 'heart_rate' THEN 2 WHEN 'body_mass' THEN 3 WHEN 'step_count' THEN 4 ELSE 5 END,
          concept, unit, sensor) AS selected_rank FROM sensor_counts
        ORDER BY preference, CASE concept
          WHEN 'blood pressure systolic' THEN 0 WHEN 'blood pressure diastolic' THEN 1
          WHEN 'heart_rate' THEN 2 WHEN 'body_mass' THEN 3 WHEN 'step_count' THEN 4 ELSE 5 END,
          concept, unit, sensor
      )
      SELECT d.date, d.concept, d.unit, d.sensor, d.samples,
        d.minimum, d.maximum, d.mean, d.total, d.latest, d.last_at,${selectedPayload}
        ${mode === 'overview-display' && !indexedLatest ? 'd.source_members,' : ''}
        ${firstAt} AS first_at, s.selected_rank
      FROM daily d JOIN selected s USING (concept, unit, sensor)
      ORDER BY s.selected_rank, d.date
    )`;
  let result;
  try {
    result = await executor.execute(sql, parameters);
  } catch (error) {
    // A partial restore can remove any derived table or column. Retry only
    // that prepare failure using the original raw query in the same snapshot.
    if (!stored || !isIncompleteQuantityDayCatalog(error)) throw error;
    return readHealthQuantityContext(
      executor,
      days,
      signal,
      family,
      dataAvailableThrough,
      indexedLatest,
      calendarTimestampKeys,
    );
  }
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const series = new Map<
    string,
    { concept: string; unit: string; source: string; days: HealthQuantityDay[] }
  >();
  for (const row of result.rows) {
    if (
      !['date', 'concept', 'unit', 'sensor', 'first_at', 'last_at'].every(
        key => typeof row[key] === 'string',
      )
    )
      throw new Error('Health context returned invalid quantity identity.');
    const numbers = [
      'samples',
      'minimum',
      'maximum',
      'mean',
      'total',
      'latest',
    ] as const;
    if (
      !numbers.every(
        key => typeof row[key] === 'number' && Number.isFinite(row[key]),
      )
    )
      throw new Error('Health context returned invalid quantity statistics.');
    const key = `${row.concept}\u0000${row.unit}\u0000${row.sensor}`;
    const entry = series.get(key) ?? {
      concept: row.concept as string,
      unit: row.unit as string,
      source: row.sensor as string,
      days: [],
    };
    entry.days.push(
      captureObservationMembers(
        {
          ...decodeQuantityDayRow(row),
          ...selectedPatternSingleRecord(
            selectedParameter !== undefined && row.selected_payload,
          ),
        },
        row.source_members,
      ),
    );
    series.set(key, entry);
  }
  return {
    series: [...series.values()],
    truncated: rawHealthQuantityTruncated,
  };
}

/** Map a validated SQL quantity row to its `HealthQuantityDay` record. */
export function decodeQuantityDayRow(
  row: Record<string, unknown>,
): HealthQuantityDay {
  return {
    date: row.date as string,
    samples: row.samples as number,
    minimum: row.minimum as number,
    maximum: row.maximum as number,
    mean: row.mean as number,
    sum: row.total as number,
    latest: row.latest as number,
    firstAt: row.first_at as string,
    lastAt: row.last_at as string,
  };
}
