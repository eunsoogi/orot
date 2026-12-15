import {
  MEAL_NUTRIENT_KEYS,
  MealMenuItemSchema,
  type MealMenuItem,
} from '@orot/domain';
import type { NutritionReferenceSearch } from '../nutritionReference/nutritionReferenceSearch';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';

export type ResolveMealMenuCatalog = (
  names: readonly string[],
  current: () => boolean,
) => Promise<ReadonlyMap<string, MealMenuItem>>;

/** A photo cannot establish a brand, recipe variant or measured amount. Attach
 * a unique literal, unbranded catalog dish using its standard reference serving.
 * Guessed, ambiguous or unmeasured items remain editable name-only entries. */
export function createMealMenuCatalogResolver(
  openReference: () => Promise<Pick<NutritionReferenceSearch, 'search'>>,
): ResolveMealMenuCatalog {
  return async (names, current) => {
    const matches = new Map<string, MealMenuItem>();
    if (!current()) return matches;
    const reference = await openReference().catch(() => undefined);
    if (!reference) return matches;
    for (const name of names) {
      if (!current()) break;
      const key = menuNameKey(name);
      if (matches.has(key)) continue;
      const foods = await reference
        .search(name, {
          kind: 'dish',
          exactUnbranded: true,
          limit: 2,
        })
        .catch(() => []);
      if (!current() || foods.length !== 1) continue;
      const [food] = foods;
      if (
        !food ||
        food.kind !== 'dish' ||
        food.manufacturer !== null ||
        food.match !== 'exact' ||
        menuNameKey(food.name) !== key
      )
        continue;
      const snapshot = MealMenuItemSchema.safeParse(
        mealFoodSnapshot({ kind: 'public', food }),
      );
      if (
        snapshot.success &&
        MEAL_NUTRIENT_KEYS.some(
          nutrient => snapshot.data.nutrientsPerServing[nutrient] !== null,
        )
      )
        matches.set(key, snapshot.data);
    }
    return matches;
  };
}
