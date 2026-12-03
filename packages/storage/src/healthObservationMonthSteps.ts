import { localQueryTimestampKeyExpression } from './localQueryTimestamp';
import {
  healthObservationChartSourceExpression,
  healthObservationMonthBoundaries,
  type HealthObservationMonthWindow,
  type HealthObservationQuantityBucket,
} from './healthObservationMonthQuantity';
import { selectDisplayStepPackets, type DisplayStepPacket } from './healthStepDisplayPackets';
import type { SqlExecutor } from './sql';

const concept = "json_extract(r.payload_json, '$.concept')";
const amount = "json_extract(r.payload_json, '$.value.amount')";
const endAt = "json_extract(r.payload_json, '$.endedAt')";
const startKey = localQueryTimestampKeyExpression('r.effective_at');
const endKey = localQueryTimestampKeyExpression(endAt);
const stepPayload = `${concept} = 'step_count'
  AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
  AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
  AND json_extract(r.payload_json, '$.value.unit') = 'count'`;

/** Preserve the Records library's existing exact category and window. Raw
 * drilldown remains paged separately; this display replaces only source totals.
 */
export async function mergeHealthObservationMonthSteps(
  db: SqlExecutor,
  window: HealthObservationMonthWindow,
  baseline: readonly HealthObservationQuantityBucket[],
): Promise<{ rows: readonly HealthObservationQuantityBucket[]; incomplete?: true }> {
  const priorities = new Map<string, number>();
  for (const row of baseline)
    if (row.unit === 'count')
      priorities.set(row.source, (priorities.get(row.source) ?? 0) + row.sampleCount);
  // A single tracker can write overlapping packets on the same day.
  // Keep the fast path when one source has at most one packet per day.
  if (priorities.size < 2 && !baseline.some((row) => row.unit === 'count' && row.sampleCount > 1))
    return { rows: baseline };
  const days = healthObservationMonthBoundaries(window);
  const lower = days[0]!.lower;
  const upper = days.at(-1)!.upper;
  const hasCovering =
    (
      await db.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'health_context_heart_covering'",
      )
    ).rows.length === 1;
  const prior = hasCovering
    ? 'health_observations r INDEXED BY health_context_heart_covering'
    : 'health_observations r';
  // Use a SELECT entry point for executors that classify row-producing statements.
  const found = await db.execute(
    `SELECT * FROM (WITH days(date, lower_key, upper_key) AS (
       SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'),
         json_extract(value,'$[2]') FROM json_each(?)
     ), recent AS MATERIALIZED (
       SELECT r.id, ${startKey} AS start_key,
         CASE WHEN typeof(${endAt}) = 'text' THEN ${endKey} ELSE ${startKey} END AS end_key,
         ${amount} AS amount, ${healthObservationChartSourceExpression} AS source
       FROM health_observations r
       WHERE ${stepPayload} AND ${startKey} >= ? AND ${startKey} < ?
     ), earlier AS (
       SELECT max(${endKey}) AS latest
       FROM ${prior}
       WHERE ${stepPayload} AND ${startKey} < ? AND ${endKey} > ?
     )
     SELECT date, lower_key, upper_key, recent.*
     FROM days JOIN recent ON start_key < upper_key
       AND (start_key >= lower_key OR end_key > lower_key)
     UNION ALL
     SELECT date, lower_key, upper_key, NULL, NULL, NULL, NULL, NULL
     FROM days JOIN earlier ON earlier.latest > lower_key)`,
    [
      JSON.stringify(days.map((day) => [day.effectiveAt, day.lower, day.upper])),
      lower,
      upper,
      lower,
      lower,
    ],
  );
  const byDay = new Map<string, { packets: DisplayStepPacket[]; partial: boolean }>();
  for (const row of found.rows) {
    if (typeof row.date !== 'string') throw new Error('Invalid step chart date.');
    const day = byDay.get(row.date) ?? { packets: [], partial: false };
    byDay.set(row.date, day);
    if (
      typeof row.id !== 'string' ||
      typeof row.start_key !== 'string' ||
      typeof row.end_key !== 'string' ||
      typeof row.lower_key !== 'string' ||
      typeof row.upper_key !== 'string' ||
      row.start_key < row.lower_key ||
      row.end_key > row.upper_key ||
      typeof row.amount !== 'number' ||
      typeof row.source !== 'string'
    ) {
      day.partial = true;
      continue;
    }
    day.packets.push({
      id: row.id,
      from: row.start_key,
      to: row.end_key,
      count: row.amount,
      source: row.source,
    });
  }
  const preferred = [...priorities]
    .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
    .map(([source]) => source);
  let incomplete = false;
  const merged = [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([effectiveAt, day]): HealthObservationQuantityBucket[] => {
      const { packets, partial } = selectDisplayStepPackets(day.packets, preferred);
      if (day.partial || partial) incomplete = true;
      if (!packets.length) return [];
      const sum = packets.reduce((total, packet) => total + packet.count, 0);
      if (!Number.isSafeInteger(sum)) throw new Error('Invalid step chart total.');
      // Buckets share one presentation series. The actual source rows and
      // their native IDs remain attached to the paged Records drilldown.
      return [
        {
          effectiveAt,
          concept: 'step_count',
          unit: 'count',
          source: priorities.size > 1 ? 'combined-step-packets' : packets[0]!.source,
          sampleCount: packets.length,
          min: packets.reduce((min, item) => Math.min(min, item.count), Infinity),
          max: packets.reduce((max, item) => Math.max(max, item.count), 0),
          mean: sum / packets.length,
          sum,
          ...(day.partial || partial ? { partial: true } : {}),
        },
      ];
    });
  return {
    rows: [...baseline.filter((row) => row.unit !== 'count'), ...merged],
    ...(incomplete ? { incomplete: true as const } : {}),
  };
}
