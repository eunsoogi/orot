import {
  MEAL_LIMITS,
  MealEntrySchema,
  MealMenuItemSchema,
  MealMenuRecognitionSchema,
  mealLocalDate,
  mealNutritionTotals,
  compareTimestamps,
  TimestampSchema,
  type MealNutritionTotals,
  type MealEntry,
  type MealMenuRecognition,
} from '@orot/domain';
import { parseLocalQueryWindow, type LocalQueryWindow } from './localQueryContracts';
import { localQueryTimestampKey, localQueryTimestampKeyExpression } from './localQueryTimestamp';
import type { SqlExecutor } from './sql';

/** Local citation identity and recognition state are separate from the recorded menu text. */
export type PeriodMeal = Pick<MealEntry, 'id' | 'occurredAt' | 'utcOffsetMinutes' | 'slot'> & {
  readonly menuNames: readonly string[];
  readonly recognition: MealMenuRecognition | null;
  /** Only populated for the authorized local Daily Summary projection. */
  readonly nutrition?: MealNutritionTotals;
  readonly localDates?: { readonly ingestedAt: string; readonly updatedAt: string };
};

const mealIdentity = MealEntrySchema.pick({
  id: true,
  occurredAt: true,
  utcOffsetMinutes: true,
  slot: true,
});
const mealFactColumns = `json_extract(m.payload_json, '$.id') AS meal_id,
       json_extract(m.payload_json, '$.occurredAt') AS occurred_at,
       json_extract(m.payload_json, '$.utcOffsetMinutes') AS offset_minutes,
       json_extract(m.payload_json, '$.slot') AS slot,
       (SELECT json_group_array(json_extract(item.value, '$.name'))
          FROM json_each(m.payload_json, '$.menuItems') item) AS names`;
const names = MealMenuItemSchema.shape.name.array().max(MEAL_LIMITS.menuItemsPerMeal);
const nutritionItems = MealMenuItemSchema.array().max(MEAL_LIMITS.menuItemsPerMeal);
const instant = localQueryTimestampKeyExpression('m.effective_at');
const inPeriod = `m.deleted_at IS NULL AND (${instant}) >= ? AND (${instant}) < ?`;
const revised = "json_extract(m.payload_json, '$.updatedAt')";
const created = "json_extract(m.payload_json, '$.createdAt')";
const ingestedKey = localQueryTimestampKeyExpression('m.ingested_at');
const revisedKey = localQueryTimestampKeyExpression(revised);
const mealDates = MealEntrySchema.pick({ createdAt: true, updatedAt: true });

type MealPeriodWindow = LocalQueryWindow & { readonly knownAt?: string };

/** Historical proof needs both real creation and the exact currently retained
 * revision. Old revisions are not reconstructed from the present row. */
function mealKnownBy(value?: string) {
  if (value === undefined) return { cutoff: undefined, sql: '', parameters: [] };
  const cutoff = TimestampSchema.parse(value);
  const key = localQueryTimestampKey(cutoff);
  return {
    cutoff,
    sql: ` AND m.ingested_at = ${created}
      AND typeof(${revised}) = 'text'
      AND strftime('%s', upper(m.ingested_at)) IS NOT NULL
      AND strftime('%s', upper(${revised})) IS NOT NULL
      AND (${ingestedKey}) <= (${revisedKey})
      AND (${ingestedKey}) <= ? AND (${revisedKey}) <= ?`,
    parameters: [key, key],
  };
}

/** The no-consent path needs a count, never menu names or individual meal times. */
export async function countMealsInPeriod(
  executor: SqlExecutor,
  period: Omit<MealPeriodWindow, 'limit'>,
): Promise<number> {
  const { fromKey, toKey } = parseLocalQueryWindow(period);
  const known = mealKnownBy(period.knownAt);
  const { rows } = await executor.execute(
    `SELECT count(*) AS total FROM meal_entries m WHERE ${inPeriod}${known.sql}`,
    [fromKey, toKey, ...known.parameters],
  );
  return Number(rows[0]!.total);
}

/**
 * Select by the requested half-open instant range. Keep each meal's own recorded
 * offset for its citation, even after travel. Only project the fields below out
 * of SQLite by default: no photo identifiers, servings, nutrients or party size.
 * Daily Summary may request local-only nutrition totals for those same rows.
 * A window count keeps omissions consistent with the bounded snapshot.
 */
export async function readMealPeriod(
  executor: SqlExecutor,
  period: MealPeriodWindow,
  localNutrition = false,
) {
  const { fromKey, toKey, limit } = parseLocalQueryWindow(period);
  const known = mealKnownBy(period.knownAt);
  const projectDates = localNutrition || known.cutoff !== undefined;
  const { rows } = await executor.execute(
    `SELECT m.id, m.effective_at, m.local_date, m.menu_recognition_json,
       ${mealFactColumns},
       ${localNutrition ? "json_extract(m.payload_json, '$.menuItems') AS local_menu," : ''}
       ${projectDates ? `m.ingested_at, ${created} AS created_at, ${revised} AS updated_at,` : ''}
       count(*) OVER () AS total
     FROM meal_entries m WHERE ${inPeriod}${known.sql}
     ORDER BY ${instant}, m.id LIMIT ?`,
    [fromKey, toKey, ...known.parameters, limit],
  );
  const records = rows.flatMap((row): PeriodMeal[] => {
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
    const dates = projectDates
      ? mealDates.safeParse({ createdAt: row.created_at, updatedAt: row.updated_at })
      : undefined;
    const localDates =
      dates?.success &&
      dates.data.createdAt === row.ingested_at &&
      compareTimestamps(dates.data.createdAt, dates.data.updatedAt) <= 0
        ? { ingestedAt: dates.data.createdAt, updatedAt: dates.data.updatedAt }
        : undefined;
    if (
      known.cutoff !== undefined &&
      (!localDates || compareTimestamps(localDates.updatedAt, known.cutoff) > 0)
    )
      return [];
    const parsed =
      localNutrition && typeof row.local_menu === 'string'
        ? nutritionItems.safeParse(JSON.parse(row.local_menu))
        : undefined;
    // Invalid or historical name-only rows do not produce estimated nutrition.
    const nutrition = parsed?.success ? mealNutritionTotals(parsed.data) : null;
    return [
      {
        ...meal,
        ...(localDates ? { localDates } : {}),
        ...(nutrition ? { nutrition } : {}),
        menuNames: names.parse(JSON.parse(String(row.names))),
        recognition:
          row.menu_recognition_json === null
            ? null
            : MealMenuRecognitionSchema.parse(JSON.parse(String(row.menu_recognition_json))),
      },
    ];
  });
  return { records, omittedCount: Number(rows[0]?.total ?? 0) - records.length };
}

/** A user-opened saved citation can follow its exact same edited meal across
 * date/slot changes. It requests only the visible row's current display facts,
 * never the period projection, photos, recognition, nutrition or provider data. */
export async function readMealCitationFacts(executor: SqlExecutor, id: string) {
  const { rows } = await executor.execute(
    `SELECT m.id, m.effective_at, m.local_date,
       ${mealFactColumns}
     FROM meal_entries m WHERE m.id = ? AND m.deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  if (!row) return;
  const identity = mealIdentity.parse({
    id: row.meal_id,
    occurredAt: row.occurred_at,
    utcOffsetMinutes: row.offset_minutes,
    slot: row.slot,
  });
  if (
    identity.id !== id ||
    identity.id !== row.id ||
    identity.occurredAt !== row.effective_at ||
    mealLocalDate(identity.occurredAt, identity.utcOffsetMinutes) !== row.local_date
  )
    return;
  const menuNames = names.parse(JSON.parse(String(row.names)));
  // Removing the last menu item edits a meal without deleting its receipt.
  return { ...identity, menuNames };
}
