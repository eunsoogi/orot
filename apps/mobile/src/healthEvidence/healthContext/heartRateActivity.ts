import {
  scopedPhysicalColumns,
  type ScopedHealthMembers,
} from './scopedHealthMembers';
import {
  healthContextCalendarParameter,
  healthContextCalendarSql,
} from './calendarSql';
import { localQueryTimestampKey } from '@orot/storage';
import type { SqlExecutor, SqlValue } from '@orot/storage';
import {
  storedHeartBindings,
  storedHeartDaysSql,
  storedHeartGroupsSql,
} from './heartActivityDays';
import { isIncompleteQuantityDayCatalog } from './quantityDaySchema';
import {
  admittedHeartSql,
  admittedWorkoutsSql,
  heartTimelineSql,
} from './heartActivitySql';
import {
  readHeartWithWorkoutPrefix,
  type AcquireHeartWorkoutPrefix,
} from './heartWorkoutPrefix';
import type {
  HealthContextDay,
  HealthQuantitySeries,
  HeartRateActivityGroup,
} from './types';

/** Enrich retained heart-rate series from local intervals only. A time overlap is not
 * a HealthKit workout association, active exercise, causation or a clinical judgment.
 * healthContextDays supplies non-overlapping local days; each day seeks the
 * existing concept/time expression index.
 * Exact half-open keys preserve DST, partial days and fractional endpoints without
 * sorting all samples together with calendar boundaries. No sample or day is capped.
 * A sorted timeline carries the maximum prior workout end, avoiding a workout scan per sample.
 * Heart candidates have one consumer, so stream them into the timeline without
 * copying every sample into a second temporary table.
 * At a shared instant, interval ends sort before workout starts and point samples after them:
 * [start, end) intervals exclude an adjacent workout, while points include a workout's start.
 * Workouts can include pauses; unmatched samples do not establish rest or inactivity.
 * With `storedTimeZone`, completed dates whose stored groups are proven for
 * this request reuse them in the same statement (heartActivityDays.ts);
 * the result is identical.
 */
export async function addHeartRateActivityContext(
  executor: SqlExecutor,
  days: readonly HealthContextDay[],
  series: readonly HealthQuantitySeries[],
  signal?: AbortSignal,
  dataAvailableThrough?: string,
  acquirePrefix?: AcquireHeartWorkoutPrefix,
  calendarTimestampKeys?: string,
  storedTimeZone?: string,
  scoped?: ScopedHealthMembers,
): Promise<readonly HealthQuantitySeries[]> {
  if (!series.some(item => item.concept === 'heart_rate')) return series;
  if (!days.length) throw new RangeError('Invalid health context days.');
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const input = {
    from: localQueryTimestampKey(days[0]!.fromInclusive),
    to: localQueryTimestampKey(days.at(-1)!.toExclusive),
    cutoff: dataAvailableThrough
      ? localQueryTimestampKey(dataAvailableThrough)
      : undefined,
    calendar: calendarTimestampKeys ?? healthContextCalendarParameter(days),
    acquirePrefix,
  };
  await scoped?.read(
    executor,
    'heart_workouts',
    'health_observation',
    `${admittedWorkoutsSql('?', '?', input.cutoff && '?', scopedPhysicalColumns)} ORDER BY r.id`,
    [input.to, input.from, ...(input.cutoff ? [input.cutoff] : [])],
  );
  await scoped?.read(
    executor,
    'heart_samples',
    'health_observation',
    `WITH days(date, from_key, to_key) AS MATERIALIZED (${healthContextCalendarSql}),
      admitted AS (${admittedHeartSql('?', '?', input.cutoff && '?', false, 'days', true)})
      SELECT ${scopedPhysicalColumns} FROM health_observations r
      JOIN (SELECT DISTINCT member_id FROM admitted) h ON h.member_id = r.id ORDER BY r.id`,
    [
      input.calendar,
      input.from,
      input.to,
      ...(input.cutoff ? [input.cutoff] : []),
    ],
  );
  // Completed dates with proven stored groups skip their raw rows in the
  // same statement. The restoration workspace keeps its own raw sweep.
  const stored =
    storedTimeZone && !acquirePrefix
      ? storedHeartBindings(days, { ...input, timeZone: storedTimeZone })
      : undefined;
  let rows;
  try {
    rows = await readHeartActivityGroups(executor, input, stored);
  } catch (error) {
    if (!stored || !isIncompleteQuantityDayCatalog(error)) throw error;
    rows = await readHeartActivityGroups(executor, input);
  }
  if (stored)
    // The raw GROUP BY emits the contexts of one date, unit and sensor in
    // binary order; stored groups follow it. Only that order is observable,
    // as groups are looked up by date, unit and sensor. Contexts are ASCII.
    rows = [...rows].sort((a, b) =>
      a.context === b.context
        ? 0
        : String(a.context) < String(b.context)
          ? -1
          : 1,
    );
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const groups = new Map<string, HeartRateActivityGroup[]>();
  for (const row of rows) {
    if (
      !['date', 'unit', 'sensor'].every(key => typeof row[key] === 'string') ||
      !['unknown', 'workout_overlap', 'no_recorded_workout_overlap'].includes(
        String(row.context),
      ) ||
      !['samples', 'minimum', 'maximum'].every(
        key => typeof row[key] === 'number' && Number.isFinite(row[key]),
      )
    )
      throw new Error(
        'Health context returned invalid heart activity statistics.',
      );
    const key = JSON.stringify([row.date, row.unit, row.sensor]);
    const items = groups.get(key) ?? [];
    items.push({
      context: row.context as HeartRateActivityGroup['context'],
      samples: row.samples as number,
      minimum: row.minimum as number,
      maximum: row.maximum as number,
    });
    groups.set(key, items);
  }
  return series.map(item =>
    item.concept !== 'heart_rate'
      ? item
      : {
          ...item,
          days: item.days.map(day => ({
            ...day,
            activityContext:
              groups.get(JSON.stringify([day.date, item.unit, item.source])) ??
              [],
          })),
        },
  );
}

/** The original calculation over raw rows. With `stored` bindings, the
 * statement first proves which dates have stored groups, classifies only
 * the other dates from raw rows and appends the stored groups. Workouts,
 * the period end and the cutoff always remain the whole request's, so the
 * period-wide rules never depend on which dates were stored. If this
 * statement admits no workouts, all samples are already known to be
 * unknown. Group the same heart rows without sorting them into the timeline. */
async function readHeartActivityGroups(
  executor: SqlExecutor,
  input: {
    from: string;
    to: string;
    cutoff?: string;
    calendar: string;
    acquirePrefix?: AcquireHeartWorkoutPrefix;
  },
  stored?: SqlValue[],
) {
  const { from, to, cutoff, calendar } = input;
  const through: SqlValue[] = cutoff ? [cutoff] : [];
  const workoutBindings = [to, from, ...through];
  const heartBindings = [from, to, ...through];
  const workoutsSql = admittedWorkoutsSql('?', '?', cutoff && '?');
  const heartSql = admittedHeartSql(
    '?',
    '?',
    cutoff && '?',
    false,
    stored ? 'missing_days' : 'days',
  );
  const releasePrefix =
    input.acquirePrefix && !stored ? await input.acquirePrefix() : undefined;
  const result = releasePrefix
    ? await readHeartWithWorkoutPrefix(executor, releasePrefix, {
        calendarSql: healthContextCalendarSql,
        calendar,
        workoutsSql,
        workoutBindings,
        heartSql,
        heartBindings,
        to,
      })
    : await executor.execute(
        `SELECT * FROM (
    WITH days(date, from_key, to_key) AS MATERIALIZED (${healthContextCalendarSql}),${stored ? `\n    ${storedHeartDaysSql},` : ''}
    workouts AS MATERIALIZED (${workoutsSql}),
    heart AS NOT MATERIALIZED (${heartSql}), ${heartTimelineSql(false)}
      UNION ALL
      SELECT h.date, h.unit, h.sensor, h.amount, 'unknown' FROM heart h
      WHERE NOT EXISTS (SELECT 1 FROM workouts)
    )
    SELECT date, unit, sensor, context, count(*) AS samples,
      min(amount) AS minimum, max(amount) AS maximum
    FROM classified GROUP BY date, unit, sensor, context${stored ? `\n    UNION ALL\n    ${storedHeartGroupsSql}` : ''}
  )`,
        [calendar, ...(stored ?? []), ...workoutBindings, ...heartBindings, to],
      );
  return result.rows;
}
