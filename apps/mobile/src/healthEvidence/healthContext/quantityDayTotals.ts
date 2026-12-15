import {
  localQueryTimestampKey,
  type SqlExecutor,
  type SqlTransaction,
} from '@orot/storage';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import { storeHeartActivityDays } from './heartActivityDays';
import { healthQuantityDailySql } from './quantityDailySql';
import {
  dayBucket,
  ensureQuantityInsertGuard,
  provenDayJoin,
  quantityDayCatalogParameter,
  quantityAlgorithm,
} from './quantityDaySchema';
import type { HealthContextDay } from './types';

/** Skip completed days on restart, including empty dates. Only calendar
 * labels leave SQLite. A concurrent invalidation simply restores raw reads. */
export async function missingHealthQuantityDays(
  executor: SqlExecutor,
  days: readonly HealthContextDay[],
  timeZone: string,
) {
  if (!days.length) return [];
  const { rows } = await executor.execute(
    `SELECT * FROM (WITH days(date, from_key, to_key) AS (${healthContextCalendarSql})
      SELECT d.date FROM days d
      ${provenDayJoin('?2', '?3')}
      WHERE m.date IS NULL AND d.from_key < d.to_key
        AND EXISTS (SELECT 1 FROM health_observations)
        AND CAST(${dayBucket('d.to_key')} AS INTEGER) - CAST(${dayBucket('d.from_key')} AS INTEGER) BETWEEN 0 AND 1)`,
    [
      healthContextCalendarParameter(days),
      timeZone,
      quantityDayCatalogParameter,
    ],
  );
  const missing = new Set(rows.map(row => row.date));
  return days.filter(day => !day.partial && missing.has(day.date));
}

/** The date owns one snapshot of all groups. Build both families together:
 * grouping by concept keeps their samples and accumulation order independent.
 * Publish only after all groups and their latest ingestion keys are present.
 * Any exception rolls back the entire batch, including replaced markers. */
export async function storeHealthQuantityDays(
  tx: SqlTransaction,
  days: readonly HealthContextDay[],
  timeZone: string,
) {
  const batch = await missingHealthQuantityDays(tx, days, timeZone);
  if (!batch.length) return 0;
  await ensureQuantityInsertGuard(tx);
  const calendar = healthContextCalendarParameter(batch);
  const dates = "SELECT json_extract(value, '$[0]') FROM json_each(?)";
  // Explicit deletion runs the dependent cleanup even with recursive triggers off.
  await tx.execute(
    `DELETE FROM health_quantity_days WHERE date IN (${dates})`,
    [calendar],
  );
  await tx.execute(
    `INSERT INTO health_quantity_days
       (date, time_zone, from_key, to_key, bucket_from, bucket_to, algorithm, engine)
       WITH days(date, from_key, to_key) AS (${healthContextCalendarSql})
       SELECT date, ?2, from_key, to_key, ${dayBucket('from_key')}, ${dayBucket('to_key')},
         ${quantityAlgorithm}, sqlite_source_id() FROM days
       WHERE EXISTS (SELECT 1 FROM health_observations)`,
    [calendar, timeZone],
  );
  // Keep the tie-breaking ID inside the ranking statement. Only the original
  // first and last timestamp strings are needed for persisted evidence.
  const daily = healthQuantityDailySql('all', false, false, undefined, 'fill');
  await tx.execute(
    `INSERT INTO health_quantity_day_totals
      (date, concept, unit, sensor, samples, minimum, maximum, mean, total, latest, last_at, first_at, newest_ingested_key)
      WITH ${daily}
      SELECT d.date, d.concept, d.unit, d.sensor, d.samples, d.minimum, d.maximum, d.mean,
        d.total, d.latest, d.last_at, substr(d.first_row, instr(d.first_row, '"') + 1), d.newest_ingested_key
      FROM daily d JOIN health_quantity_days m ON m.date = d.date WHERE m.newest_ingested_key IS NULL`,
    [
      calendar,
      localQueryTimestampKey(batch[0]!.fromInclusive),
      localQueryTimestampKey(batch[batch.length - 1]!.toExclusive),
    ],
  );
  await storeHeartActivityDays(
    tx,
    calendar,
    localQueryTimestampKey(batch[0]!.fromInclusive),
    localQueryTimestampKey(batch[batch.length - 1]!.toExclusive),
  );
  // Publishing the totals key makes the date, its totals and its heart
  // overlap groups visible to readers together.
  const result = await tx.execute(
    `UPDATE health_quantity_days SET newest_ingested_key = coalesce((
       SELECT max(t.newest_ingested_key) FROM health_quantity_day_totals t
       WHERE t.date = health_quantity_days.date), '')
     WHERE date IN (${dates}) AND newest_ingested_key IS NULL`,
    [calendar],
  );
  return result.rowsAffected ?? batch.length;
}
