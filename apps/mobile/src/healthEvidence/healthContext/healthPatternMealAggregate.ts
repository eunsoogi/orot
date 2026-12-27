import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { shiftDate } from './calendarDate';
import type { PatternMealSpan } from './healthPatternMealNight';

export type PatternMealDay = Readonly<{ first: string; last: string }>;
export type SelectedPatternMeal = Readonly<{ id: string; occurredAt: string }>;

const key = localQueryTimestampKeyExpression('m.effective_at');
// The recorded time column is enough. The payload, which holds the menu, and
// the photo table are never read here.
const mealsBySpan = (columns: string) =>
  // The protected database admits only statements that start with SELECT as reads.
  `SELECT * FROM (WITH span AS MATERIALIZED (
      SELECT json_extract(value, '$[0]') AS date, json_extract(value, '$[1]') AS from_key,
        json_extract(value, '$[2]') AS to_key FROM json_each(?)
    ), meal AS MATERIALIZED (
      SELECT m.id, m.effective_at AS at, ${key} AS key FROM meal_entries m
      WHERE m.deleted_at IS NULL AND m.local_date BETWEEN ? AND ?
    )
    SELECT span.date, ${columns} FROM span
      JOIN meal ON meal.key >= span.from_key AND meal.key < span.to_key
    GROUP BY span.date)`;

function parameters(spans: readonly PatternMealSpan[]) {
  const dates = spans.map(span => span.date).sort();
  return [
    JSON.stringify(spans.map(span => [span.date, span.fromKey, span.toKey])),
    // A meal keeps the local date of its own UTC offset, at most one day away
    // from this window's date; one more day holds the hours after midnight.
    shiftDate(dates[0]!, -1),
    shiftDate(dates.at(-1)!, 2),
  ];
}

const extreme = (value: unknown): unknown[] =>
  typeof value === 'string' ? (JSON.parse(value) as unknown[]) : [];

/** First and last recorded meal time of each day that has one. A day without
 * a meal record is absent, never a day without a meal. Returns no meal IDs. */
export async function readHealthPatternMealDays(
  tx: SqlExecutor,
  spans: readonly PatternMealSpan[],
): Promise<ReadonlyMap<string, PatternMealDay>> {
  const result = new Map<string, PatternMealDay>();
  if (!spans.length) return result;
  const { rows } = await tx.execute(
    mealsBySpan(
      'min(json_array(meal.key, meal.at)) AS first, max(json_array(meal.key, meal.at)) AS last',
    ),
    parameters(spans),
  );
  for (const row of rows) {
    const first = extreme(row.first)[1];
    const last = extreme(row.last)[1];
    if (
      typeof row.date === 'string' &&
      typeof first === 'string' &&
      typeof last === 'string'
    )
      result.set(row.date, { first, last });
  }
  return result;
}

/** Selection is the only path to a meal ID: the one meal that set the first or
 * last time of each already paired day. */
export async function readSelectedPatternMeals(
  tx: SqlExecutor,
  spans: readonly PatternMealSpan[],
  side: keyof PatternMealDay,
): Promise<ReadonlyMap<string, SelectedPatternMeal>> {
  const result = new Map<string, SelectedPatternMeal>();
  if (!spans.length) return result;
  const { rows } = await tx.execute(
    mealsBySpan(
      `${side === 'first' ? 'min' : 'max'}(json_array(meal.key, meal.at, meal.id)) AS chosen`,
    ),
    parameters(spans),
  );
  for (const row of rows) {
    const [, occurredAt, id] = extreme(row.chosen);
    if (
      typeof row.date === 'string' &&
      typeof occurredAt === 'string' &&
      typeof id === 'string'
    )
      result.set(row.date, { id, occurredAt });
  }
  return result;
}
