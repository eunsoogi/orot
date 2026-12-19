import {
  CustomFoodSchema,
  MEAL_LIMITS,
  customFoodServingKey,
  normalizeFoodName,
  type CustomFood,
} from '@orot/domain';
import type { SqlDatabase, SqlExecutor, SqlTransaction } from './sql';

/**
 * The person's own foods. A food is unique by comparable name and serving, so
 * saving the same food twice asks to update the existing one instead. Editing
 * or deleting a custom food never changes past meals: meals keep a copy.
 * The 2,000-food limit is enforced here; nothing is ever removed automatically.
 */
export class CustomFoodDuplicateError extends Error {
  constructor(readonly existingId: string) {
    super('A food with the same name and serving already exists.');
    this.name = 'CustomFoodDuplicateError';
  }
}

export class CustomFoodLimitError extends Error {
  constructor() {
    super('The custom food limit has been reached.');
    this.name = 'CustomFoodLimitError';
  }
}

function row(food: CustomFood) {
  const parsed = CustomFoodSchema.parse(food);
  return {
    parsed,
    normalizedName: normalizeFoodName(parsed.name),
    servingKey: customFoodServingKey(parsed),
  };
}

async function assertNoDuplicate(executor: SqlExecutor, food: ReturnType<typeof row>) {
  const existing = await executor.execute(
    'SELECT id FROM custom_foods WHERE normalized_name = ? AND serving_key = ? AND id != ?',
    [food.normalizedName, food.servingKey, food.parsed.id],
  );
  if (existing.rows[0]) throw new CustomFoodDuplicateError(String(existing.rows[0].id));
}

export async function createCustomFood(database: SqlDatabase, food: CustomFood): Promise<void> {
  await database.transaction((transaction) => writeCustomFood(transaction, food, 'create'));
}

export async function updateCustomFood(database: SqlDatabase, food: CustomFood): Promise<void> {
  await database.transaction((transaction) => writeCustomFood(transaction, food, 'update'));
}

/** Use the caller's transaction when a personal food and its meal snapshot must save together. */
export async function writeCustomFood(
  transaction: SqlTransaction,
  food: CustomFood,
  operation: 'create' | 'update',
): Promise<void> {
  const value = row(food);
  if (!value.normalizedName) throw new RangeError('A food name needs visible characters.');
  await assertNoDuplicate(transaction, value);
  if (operation === 'create') {
    const count = await transaction.execute('SELECT count(*) AS foods FROM custom_foods');
    if (Number(count.rows[0]?.foods) >= MEAL_LIMITS.customFoodMaximum)
      throw new CustomFoodLimitError();
    await transaction.execute(
      'INSERT INTO custom_foods (id, normalized_name, serving_key, updated_at, last_used_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
      [
        value.parsed.id,
        value.normalizedName,
        value.servingKey,
        value.parsed.updatedAt,
        value.parsed.lastUsedAt,
        JSON.stringify(value.parsed),
      ],
    );
  } else {
    const result = await transaction.execute(
      'UPDATE custom_foods SET normalized_name = ?, serving_key = ?, updated_at = ?, last_used_at = ?, payload_json = ? WHERE id = ?',
      [
        value.normalizedName,
        value.servingKey,
        value.parsed.updatedAt,
        value.parsed.lastUsedAt,
        JSON.stringify(value.parsed),
        value.parsed.id,
      ],
    );
    if (result.rowsAffected === 0) throw new Error('The custom food does not exist.');
  }
}

export async function deleteCustomFood(executor: SqlExecutor, id: string): Promise<void> {
  await executor.execute('DELETE FROM custom_foods WHERE id = ?', [id]);
}

/** Marks a food as used now so recently used foods rank first. */
export async function touchCustomFood(executor: SqlExecutor, id: string, usedAt: string) {
  const current = await readCustomFood(executor, id);
  if (!current) return;
  const parsed = CustomFoodSchema.parse({ ...current, lastUsedAt: usedAt });
  await executor.execute(
    'UPDATE custom_foods SET last_used_at = ?, payload_json = ? WHERE id = ?',
    [usedAt, JSON.stringify(parsed), id],
  );
}

export async function readCustomFood(
  executor: SqlExecutor,
  id: string,
): Promise<CustomFood | null> {
  const rows = await executor.execute('SELECT payload_json FROM custom_foods WHERE id = ?', [id]);
  const value = rows.rows[0]?.payload_json;
  return typeof value === 'string' ? CustomFoodSchema.parse(JSON.parse(value)) : null;
}

/** Photo analysis may snapshot a person's food on an exact name only, and
 * cannot choose a serving when that name has several personal definitions. */
export async function readUniqueCustomFoodByName(
  executor: SqlExecutor,
  name: string,
): Promise<CustomFood | null> {
  const key = normalizeFoodName(name);
  if (!key) return null;
  const { rows } = await executor.execute(
    'SELECT id FROM custom_foods WHERE normalized_name = ? LIMIT 2',
    [key],
  );
  const id = rows[0]?.id;
  return rows.length === 1 && typeof id === 'string' ? readCustomFood(executor, id) : null;
}

/** All custom foods, most recently used first, then most recently changed. */
export async function listCustomFoods(executor: SqlExecutor): Promise<CustomFood[]> {
  const rows = await executor.execute(
    'SELECT payload_json FROM custom_foods ORDER BY last_used_at IS NULL, last_used_at DESC, updated_at DESC, id',
  );
  return rows.rows.map((value) => CustomFoodSchema.parse(JSON.parse(String(value.payload_json))));
}
