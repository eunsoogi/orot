import { normalizeFoodName, type CustomFood } from '@orot/domain';
import {
  NUTRITION_REFERENCE_RESULT_LIMIT,
  type NutritionReferenceKind,
} from '../nutritionReference/nutritionReferenceQuery';
import type {
  NutritionReferenceFood,
  NutritionReferenceSearch,
} from '../nutritionReference/nutritionReferenceSearch';

export type MealFoodFilter = 'all' | 'custom' | NutritionReferenceKind;

export type MealFoodSearchResult =
  | { kind: 'custom'; food: CustomFood }
  | { kind: 'public'; food: NutritionReferenceFood };

export type MealFoodSearchSources = {
  /** The personal food store returns most recently used foods first. */
  listCustomFoods(): Promise<readonly CustomFood[]>;
  openReference(): Promise<NutritionReferenceSearch>;
};

/** Local foods always rank first and share a single result limit with the public DB. */
export async function searchMealFoods(
  sources: MealFoodSearchSources,
  query: string,
  filter: MealFoodFilter,
): Promise<MealFoodSearchResult[]> {
  const normalized = normalizeFoodName(query);
  if (!normalized) return [];

  const results: MealFoodSearchResult[] = [];
  if (filter === 'all' || filter === 'custom') {
    const customFoods = await sources.listCustomFoods();
    for (const food of customFoods) {
      if (normalizeFoodName(food.name).includes(normalized)) {
        results.push({ kind: 'custom', food });
        if (results.length === NUTRITION_REFERENCE_RESULT_LIMIT) break;
      }
    }
  }

  const limit = NUTRITION_REFERENCE_RESULT_LIMIT - results.length;
  if (filter !== 'custom' && limit > 0) {
    const reference = await sources.openReference();
    const publicFoods = await reference.search(query, {
      ...(filter === 'all' ? {} : { kind: filter }),
      limit,
    });
    for (const food of publicFoods) results.push({ kind: 'public', food });
  }
  return results;
}
