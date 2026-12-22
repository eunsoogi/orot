import type { MealMenuItem } from '@orot/domain';
import { listCustomFoods, type SqlTransaction } from '@orot/storage';
import { matchCustomMealFoods } from './mealFoodSearch';
import { parseMealFoodSnapshot } from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';

/** Resolve personal foods inside the meal write transaction using the same
 * matching and recency order as Food Search's All tab. Personal foods rank
 * ahead of public rows and never leave the device during model inference. */
export async function includePersonalMealFoods(
  tx: SqlTransaction,
  names: readonly string[],
  existing: readonly MealMenuItem[],
  catalog: ReadonlyMap<string, MealMenuItem> | undefined,
  current: () => boolean,
): Promise<ReadonlyMap<string, MealMenuItem> | undefined> {
  if (!names.length || !current()) return catalog;
  const customFoods = await listCustomFoods(tx).catch(() => null);
  if (!customFoods?.length || !current()) return catalog;
  let resolved: Map<string, MealMenuItem> | undefined;
  const known = new Set(existing.map(item => menuNameKey(item.name)));
  for (const name of names) {
    if (!current()) return catalog;
    const key = menuNameKey(name);
    if (known.has(key)) continue;
    const [match] = matchCustomMealFoods(customFoods, name, 1);
    if (!match) continue;
    const item = parseMealFoodSnapshot(match);
    if (item) (resolved ??= new Map(catalog)).set(key, item);
  }
  return resolved ?? catalog;
}

/** Prefer a real personal Food Search All match over an owned visual example. */
export async function resolveRecognizedCatalogWithPersonal(
  tx: SqlTransaction,
  recognized: {
    readonly names: readonly string[];
    readonly catalog?: ReadonlyMap<string, MealMenuItem>;
  },
  fallback: { readonly names: readonly string[] } | undefined,
  existing: readonly MealMenuItem[],
  current: () => boolean,
) {
  if (fallback && recognized.names !== fallback.names) {
    const personal = await includePersonalMealFoods(
      tx,
      fallback.names,
      existing,
      undefined,
      current,
    );
    if (personal?.size) return { names: fallback.names, catalog: personal };
  }
  return {
    names: recognized.names,
    catalog: await includePersonalMealFoods(
      tx,
      recognized.names,
      existing,
      recognized.catalog,
      current,
    ),
  };
}
