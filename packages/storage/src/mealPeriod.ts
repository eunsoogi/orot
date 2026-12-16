import {
  MEAL_LIMITS,
  MealEntrySchema,
  MealMenuItemSchema,
  MealMenuRecognitionSchema,
  mealLocalDate,
  type MealEntry,
  type MealMenuRecognition,
} from '@orot/domain';
import { parseLocalQueryWindow, type LocalQueryWindow } from './localQueryContracts';
import { localQueryTimestampKeyExpression } from './localQueryTimestamp';
import type { SqlExecutor, SqlResult } from './sql';

/** Local citation identity and recognition state are separate from the recorded menu text. */
export type PeriodMeal = Pick<MealEntry, 'id' | 'occurredAt' | 'utcOffsetMinutes' | 'slot'> & {
  readonly menuNames: readonly string[];
  readonly recognition: MealMenuRecognition | null;
};

const mealIdentity = MealEntrySchema.pick({
  id: true,
  occurredAt: true,
  utcOffsetMinutes: true,
  slot: true,
});
const names = MealMenuItemSchema.shape.name.array().max(MEAL_LIMITS.menuItemsPerMeal);
const instant = localQueryTimestampKeyExpression('m.effective_at');
const inPeriod = `m.deleted_at IS NULL AND (${instant}) >= ? AND (${instant}) < ?`;

const mealFactColumns = `m.id, m.effective_at, m.local_date, m.menu_recognition_json,
       json_extract(m.payload_json, '$.id') AS meal_id,
       json_extract(m.payload_json, '$.occurredAt') AS occurred_at,
       json_extract(m.payload_json, '$.utcOffsetMinutes') AS offset_minutes,
       json_extract(m.payload_json, '$.slot') AS slot,
       (SELECT json_group_array(json_extract(item.value, '$.name'))
          FROM json_each(m.payload_json, '$.menuItems') item) AS names`;

function projectMealFact(row: SqlResult['rows'][number]): PeriodMeal {
  const meal = mealIdentity.parse({
    id: row.meal_id,
    occurredAt: row.occurred_at,
    utcOffsetMinutes: row.offset_minutes,
    slot: row.slot,
  });
  if (
    meal.id !== row.id ||
    meal.occurredAt !== row.effective_at ||
    mealLocalDate(meal.occurredAt, meal.utcOffsetMinutes) !== row.local_date
  )
    throw new Error('Meal identity is inconsistent.');
  return {
    ...meal,
    menuNames: names.parse(JSON.parse(String(row.names))),
    recognition:
      row.menu_recognition_json === null
        ? null
        : MealMenuRecognitionSchema.parse(JSON.parse(String(row.menu_recognition_json))),
  };
}

/** Reopen one local saved citation by committed row ID, even if its time or
 * menu changed. Share the bounded fact projection; never read photo metadata. */
export async function readMealCitationFact(
  executor: SqlExecutor,
  id: string,
): Promise<PeriodMeal | null> {
  const { rows } = await executor.execute(
    `SELECT ${mealFactColumns} FROM meal_entries m
     WHERE m.id = ? AND m.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ? projectMealFact(rows[0]) : null;
}

/** The no-consent path needs a count, never menu names or individual meal times. */
export async function countMealsInPeriod(
  executor: SqlExecutor,
  period: Omit<LocalQueryWindow, 'limit'>,
): Promise<number> {
  const { fromKey, toKey } = parseLocalQueryWindow(period);
  const { rows } = await executor.execute(
    `SELECT count(*) AS total FROM meal_entries m WHERE ${inPeriod}`,
    [fromKey, toKey],
  );
  return Number(rows[0]!.total);
}

/**
 * Select by the requested half-open instant range. Keep each meal's own recorded
 * offset for its citation, even after travel. Only project the fields below out
 * of SQLite: no photo identifiers, servings, nutrients or party size. A window
 * count keeps omissions consistent with the bounded rows in the same snapshot.
 */
export async function readMealPeriod(executor: SqlExecutor, period: LocalQueryWindow) {
  const { fromKey, toKey, limit } = parseLocalQueryWindow(period);
  const { rows } = await executor.execute(
    `SELECT ${mealFactColumns}, count(*) OVER () AS total
     FROM meal_entries m WHERE ${inPeriod}
     ORDER BY ${instant}, m.id LIMIT ?`,
    [fromKey, toKey, limit],
  );
  const records = rows.map(projectMealFact);
  return { records, omittedCount: Number(rows[0]?.total ?? 0) - records.length };
}
