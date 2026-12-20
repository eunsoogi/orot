import { listCustomFoods } from '@orot/storage';
import { openBundledNutritionReference } from '../nutritionReference/openBundledNutritionReference';
import { openLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import { searchMealFoods, type MealFoodFilter } from './mealFoodSearch';

/** Private foods stay in the record store while public queries use the read-only app bundle. */
export function searchLocalMealFoods(
  query: string,
  filter: MealFoodFilter,
  signal?: AbortSignal,
) {
  return searchMealFoods(
    {
      listCustomFoods: async () =>
        listCustomFoods(await openLocalAgentMemoryDatabase()),
      openReference: openBundledNutritionReference,
    },
    query,
    filter,
    signal,
  );
}
