import type { MealMenuItem } from '@orot/domain';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import { searchMealFoods } from './mealFoodSearch';
import { parseMealFoodSnapshot } from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';

export type MealCatalogReference = Pick<
  ManualNutritionReferenceSearch,
  'search' | 'searchSimilar'
>;

export type ResolveMealMenuCatalogOptions = {
  readonly mode?: 'canonical-only';
  readonly signal?: AbortSignal;
};

export type ResolveMealMenuCatalog = (
  names: readonly string[],
  current: () => boolean,
  options?: ResolveMealMenuCatalogOptions,
) => Promise<ReadonlyMap<string, MealMenuItem>>;

/** Resolve recognized names locally through Food Search's All ranking and
 * preserve the returned row's original serving and nullable nutrient values. */
export function createMealMenuCatalogResolver(
  openReference: () => Promise<MealCatalogReference>,
): ResolveMealMenuCatalog {
  return async (names, current, options) => {
    const matches = new Map<string, MealMenuItem>();
    const signal = options?.signal;
    if (!names.length || !current() || signal?.aborted) return matches;
    const reference = await openReference().catch(() => undefined);
    if (!reference || !current() || signal?.aborted) return matches;
    const sources = {
      listCustomFoods: async () => [],
      openReference: async () => reference,
    };
    for (const name of names) {
      if (!current() || signal?.aborted) break;
      const key = menuNameKey(name);
      if (matches.has(key)) continue;
      if (options?.mode === 'canonical-only') {
        // Owned visual examples verify only an exact retrievable catalog name.
        const rows = await reference
          .search(name, { limit: NUTRITION_REFERENCE_RESULT_LIMIT })
          .catch(() => []);
        if (!current() || signal?.aborted) break;
        const exact = rows
          .map(food => parseMealFoodSnapshot({ kind: 'public', food }))
          .find(item => item?.name === name);
        if (exact) matches.set(key, exact);
        continue;
      }
      const results = await searchMealFoods(sources, name, 'all', signal).catch(
        () => [],
      );
      if (!current() || signal?.aborted) break;
      const top = results[0] && parseMealFoodSnapshot(results[0]);
      if (top) matches.set(key, top);
    }
    return matches;
  };
}
