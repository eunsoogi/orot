import { MealMenuItemSchema, type MealMenuItem } from '@orot/domain';
import { readUniqueCustomFoodByName, type SqlTransaction } from '@orot/storage';
import {
  hasLinkableMealFoodNutrition,
  mealFoodSnapshot,
} from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';

/** Only the current meal's encrypted transaction may contribute personal
 * nutrition. Do not search private names during inference or replace a public
 * match, person-edited row, ambiguous definition or disputed package. */
export async function includeExactPersonalMealFoods(
  tx: SqlTransaction,
  names: readonly string[],
  existing: readonly MealMenuItem[],
  catalog: ReadonlyMap<string, MealMenuItem> | undefined,
  allowed: ReadonlySet<string>,
  current: () => boolean,
): Promise<ReadonlyMap<string, MealMenuItem> | undefined> {
  let resolved: Map<string, MealMenuItem> | undefined;
  const known = new Set(existing.map(item => menuNameKey(item.name)));
  for (const name of names) {
    if (!current()) return catalog;
    const key = menuNameKey(name);
    if (!allowed.has(key) || known.has(key) || catalog?.has(key)) continue;
    const food = await readUniqueCustomFoodByName(tx, name).catch(() => null);
    if (!food || !current()) continue;
    const item = MealMenuItemSchema.safeParse(
      mealFoodSnapshot({ kind: 'custom', food }),
    );
    if (item.success && hasLinkableMealFoodNutrition(item.data)) {
      (resolved ??= new Map(catalog)).set(key, item.data);
    }
  }
  return resolved ?? catalog;
}
