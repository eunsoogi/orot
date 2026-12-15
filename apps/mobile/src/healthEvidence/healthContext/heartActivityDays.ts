import type { SqlExecutor, SqlValue } from '@orot/storage';
import { healthContextCalendarSql } from './calendarSql';
import {
  admittedHeartSql,
  admittedWorkoutsSql,
  heartTimelineSql,
  workoutIngestionKey,
} from './heartActivitySql';
import {
  provenDayJoin,
  quantityDayCatalogParameter,
} from './quantityDaySchema';
import type { HealthContextDay } from './types';

/** Store the overlap groups of one fill batch with its pending markers.
 * ?1 is the batch calendar and ?2, ?3 its limits. The classification is the
 * raw one without the two period-wide rules: it assumes that some workout is
 * admitted and keeps samples that end after the batch. Workouts are read up
 * to the latest sample end, so a sample that crosses midnight or the batch
 * end still sees every workout it overlaps. Each marker then records the
 * latest sample end (heart_reach) and the newest ingestion of its samples
 * and of every workout that can touch them (heart_ingested_key). */
export async function storeHeartActivityDays(
  tx: SqlExecutor,
  calendar: string,
  from: string,
  to: string,
) {
  await tx.execute(
    `INSERT INTO health_quantity_day_heart
      (date, unit, sensor, context, samples, minimum, maximum, reach, ingested_key)
      SELECT * FROM (
      WITH days(date, from_key, to_key) AS MATERIALIZED (${healthContextCalendarSql}),
      heart AS MATERIALIZED (${admittedHeartSql('?2', '?3', undefined, true)}),
      workouts AS MATERIALIZED (${admittedWorkoutsSql(
        '(SELECT max(coalesce(max(end_key), ?3), ?3) FROM heart)',
        '?2',
      )}), ${heartTimelineSql(true)}
      )
      SELECT date, unit, sensor, context, count(*), min(amount), max(amount),
        max(end_key), max(ingested_key)
      FROM classified GROUP BY date, unit, sensor, context)`,
    [calendar, from, to],
  );
  const dates = "SELECT json_extract(value, '$[0]') FROM json_each(?1)";
  const own = 't.date = health_quantity_days.date';
  await tx.execute(
    `UPDATE health_quantity_days SET heart_reach = max(to_key, coalesce((
       SELECT max(t.reach) FROM health_quantity_day_heart t WHERE ${own}), to_key))
     WHERE date IN (${dates}) AND newest_ingested_key IS NULL`,
    [calendar],
  );
  await tx.execute(
    `UPDATE health_quantity_days SET heart_ingested_key = max(
       coalesce((SELECT max(t.ingested_key) FROM health_quantity_day_heart t WHERE ${own}), ''),
       coalesce((${admittedWorkoutsSql(
         'health_quantity_days.heart_reach',
         'health_quantity_days.from_key',
         undefined,
         workoutIngestionKey,
       )}), ''))
     WHERE date IN (${dates}) AND newest_ingested_key IS NULL`,
    [calendar],
  );
}

/** Coverage of a request, consumed in the same statement as the raw
 * calculation, so a read adds no statement. A date is stored only when its
 * marker matches the request's time zone and exact local bounds, the
 * algorithm, SQLite engine and catalog (provenDayJoin), when no sample of it
 * ends after the period end, and when no sample or workout that can touch
 * it was ingested after the request's cutoff. The two edge dates of a
 * clipped period always stay raw. All other dates form `missing_days`.
 * Parameters are positional, in storedHeartBindings order. */
export const storedHeartDaysSql = `checked_days AS MATERIALIZED (
        SELECT d.*, m.date AS stored_date FROM days d ${provenDayJoin('?', '?')}
          AND m.heart_reach <= ? AND m.heart_ingested_key IS NOT NULL
          AND (? IS NULL OR m.heart_ingested_key <= ?)
          AND d.date IS NOT ? AND d.date IS NOT ?
      ), missing_days AS MATERIALIZED (
        SELECT date, from_key, to_key FROM checked_days WHERE stored_date IS NULL
      )`;

export function storedHeartBindings(
  days: readonly HealthContextDay[],
  input: { to: string; cutoff?: string; timeZone: string },
): SqlValue[] {
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const cutoff = input.cutoff ?? null;
  return [
    input.timeZone,
    quantityDayCatalogParameter,
    input.to,
    cutoff,
    cutoff,
    first.partial ? first.date : null,
    last.partial ? last.date : null,
  ];
}

/** Stored groups of the proven dates, in the raw groups' column shape.
 * `workouts` holds the whole period's admitted workouts. When there is
 * none, every group of a date, unit and sensor folds into one `unknown`
 * group, as in the raw rule; this is decided once for the period, never
 * per date. Sum, minimum and maximum of disjoint groups equal those of
 * their samples. */
export const storedHeartGroupsSql = `SELECT t.date, t.unit, t.sensor,
      CASE WHEN EXISTS (SELECT 1 FROM workouts) THEN t.context ELSE 'unknown' END AS context,
      sum(t.samples) AS samples, min(t.minimum) AS minimum, max(t.maximum) AS maximum
    FROM checked_days c JOIN health_quantity_day_heart t ON t.date = c.stored_date
    GROUP BY 1, 2, 3, 4`;

/** A warm connection can outlive a partial restore or an older catalog.
 * SQLite resolves tables and columns before the catalog proof runs; only
 * then does the request repeat the raw statement. */
export function isMissingHeartDayCatalog(error: unknown) {
  return /\bno such (?:table|column): (?:main\.)?(?:[mt]\.)?(?:health_quantity_day(?:s|_totals|_heart)|heart_\w+)\b/iu.test(
    String(error),
  );
}
