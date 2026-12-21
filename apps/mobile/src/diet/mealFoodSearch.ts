import { normalizeFoodName, type CustomFood } from '@orot/domain';
import {
  NUTRITION_REFERENCE_RESULT_LIMIT,
  type NutritionReferenceKind,
} from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';

export type MealFoodFilter = 'all' | 'custom' | NutritionReferenceKind;

export type MealFoodSearchResult =
  | { kind: 'custom'; food: CustomFood }
  | { kind: 'public'; food: NutritionReferenceFood };

export type MealFoodSearchSources = {
  /** The personal food store returns most recently used foods first. */
  listCustomFoods(): Promise<readonly CustomFood[]>;
  openReference(): Promise<
    Pick<ManualNutritionReferenceSearch, 'search' | 'searchSimilar'>
  >;
};

/** Match personal foods in the store's usage-recency order with the same
 * normalized substring rule used by both Food Search and automatic linking. */
export function matchCustomMealFoods(
  customFoods: readonly CustomFood[],
  query: string,
  limit = NUTRITION_REFERENCE_RESULT_LIMIT,
): MealFoodSearchResult[] {
  const normalized = normalizeFoodName(query);
  if (!normalized || limit <= 0) return [];
  const results: MealFoodSearchResult[] = [];
  for (const food of customFoods) {
    if (normalizeFoodName(food.name).includes(normalized)) {
      results.push({ kind: 'custom', food });
      if (results.length === limit) break;
    }
  }
  return results;
}

/** Personal and exact catalog results retain their order. Similarity only fills
 * the remainder of the same page and never supplies or changes a food record. */
export async function searchMealFoods(
  sources: MealFoodSearchSources,
  query: string,
  filter: MealFoodFilter,
  signal?: AbortSignal,
): Promise<MealFoodSearchResult[]> {
  const normalized = normalizeFoodName(query);
  if (!normalized || signal?.aborted) return [];

  const results: MealFoodSearchResult[] = [];
  if (filter === 'all' || filter === 'custom') {
    const customFoods = await sources.listCustomFoods();
    if (signal?.aborted) return [];
    results.push(...matchCustomMealFoods(customFoods, query));
  }

  const limit = NUTRITION_REFERENCE_RESULT_LIMIT - results.length;
  if (filter !== 'custom' && limit > 0) {
    const reference = await sources.openReference();
    if (signal?.aborted) return [];
    const kind = filter === 'all' ? undefined : filter;
    const keyword = await reference.search(query, {
      ...(kind === undefined ? {} : { kind }),
      limit,
    });
    if (signal?.aborted) return [];
    const distinct = new Map<string, NutritionReferenceFood>();
    for (const food of keyword)
      if (!distinct.has(food.code)) distinct.set(food.code, food);
    const remaining = limit - distinct.size;
    if (remaining > 0 && reference.searchSimilar) {
      const similar = await reference
        .searchSimilar(query, {
          kind,
          limit: remaining,
          signal,
          keyword: [...distinct.values()],
        })
        .catch(() => []);
      if (signal?.aborted) return [];
      for (const food of similar)
        if (!distinct.has(food.code)) distinct.set(food.code, food);
    }
    for (const food of [...distinct.values()].slice(0, limit))
      results.push({ kind: 'public', food });
  }
  return results;
}
