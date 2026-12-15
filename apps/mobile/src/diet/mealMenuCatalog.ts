import {
  MEAL_NUTRIENT_KEYS,
  MealMenuItemSchema,
  type MealMenuItem,
} from '@orot/domain';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type {
  NutritionReferenceFood,
  NutritionReferenceSearch,
} from '../nutritionReference/nutritionReferenceSearch';
import { mealFoodSnapshot } from './mealFoodSnapshot';
import { menuNameKey } from './mealMenuRecognitionResponse';

export type ResolveMealMenuCatalog = (
  names: readonly string[],
  current: () => boolean,
) => Promise<ReadonlyMap<string, MealMenuItem>>;

const icedCoffeeNames = new Set([
  '아이스커피',
  '커피아이스',
  '냉커피',
  'icedcoffee',
  'coffeeiced',
  'icecoffee',
]);

/** Unlike a typed search, comparison for an automatic choice must keep every
 * bracketed word: e.g. a 참치 variant is not plain 김밥. */
function completeFoodName(name: string): string {
  return foodSearchName(name.replace(/[()[\]{}]/gu, ' '));
}

function catalogServing(
  food: NutritionReferenceFood,
): MealMenuItem | undefined {
  const parsed = MealMenuItemSchema.safeParse(
    mealFoodSnapshot({ kind: 'public', food }),
  );
  return parsed.success &&
    MEAL_NUTRIENT_KEYS.some(
      key => parsed.data.nutrientsPerServing[key] !== null,
    )
    ? parsed.data
    : undefined;
}

function genericLiquidCoffee(foods: readonly NutritionReferenceFood[]) {
  // The bundled generic liquid drink is a fallback reference for composition,
  // not an identification of cold preparation, recipe, brand or amount eaten.
  for (const food of foods) {
    if (
      food.kind !== 'processed' ||
      food.manufacturer !== null ||
      completeFoodName(food.name) !== '커피' ||
      food.representativeName === null ||
      completeFoodName(food.representativeName) !== '액상커피' ||
      food.category === null ||
      completeFoodName(food.category) !== '음료류'
    )
      continue;
    const item = catalogServing(food);
    if (item?.servingUnit === 'ml') return item;
  }
}

function rankCatalogDish(
  name: string,
  foods: readonly NutritionReferenceFood[],
) {
  const wanted = completeFoodName(name);
  const icedCoffee = icedCoffeeNames.has(wanted);
  const preferredUnit = icedCoffee
    ? 'ml'
    : wanted.endsWith('김밥')
      ? 'g'
      : null;
  let winner:
    { item: MealMenuItem; nameRank: number; unitRank: number } | undefined;
  for (const food of foods) {
    if (food.kind !== 'dish' || food.manufacturer !== null) continue;
    const candidate = completeFoodName(food.name);
    const nameRank =
      menuNameKey(food.name) === menuNameKey(name)
        ? 0
        : candidate === wanted
          ? 1
          : icedCoffee && icedCoffeeNames.has(candidate)
            ? 2
            : 3;
    if (nameRank === 3) continue;
    const item = catalogServing(food);
    if (!item) continue;
    const unitRank =
      preferredUnit && item.servingUnit !== preferredUnit ? 1 : 0;
    // An exact source name beats equivalent spelling. For otherwise identical
    // rolls/drinks prefer a natural basis; remaining ties keep catalog order.
    if (
      !winner ||
      nameRank < winner.nameRank ||
      (nameRank === winner.nameRank && unitRank < winner.unitRank)
    )
      winner = { item, nameRank, unitRank };
  }
  return winner?.item;
}

/** Photo analysis uses the strongest credible unbranded catalog dish and its
 * source serving. No result is assumed to be a measured plate or a specific café. */
export function createMealMenuCatalogResolver(
  openReference: () => Promise<Pick<NutritionReferenceSearch, 'search'>>,
): ResolveMealMenuCatalog {
  return async (names, current) => {
    const matches = new Map<string, MealMenuItem>();
    if (!names.length || !current()) return matches;
    const reference = await openReference().catch(() => undefined);
    if (!reference) return matches;
    const exact = (query: string, kind: 'dish' | 'processed' = 'dish') =>
      reference
        .search(query, {
          kind,
          exactUnbranded: true,
          limit: NUTRITION_REFERENCE_RESULT_LIMIT,
        })
        .catch(() => []);
    for (const name of names) {
      if (!current()) break;
      const key = menuNameKey(name);
      if (matches.has(key)) continue;
      const foods = await exact(name);
      if (!current()) break;
      let item = rankCatalogDish(name, foods);
      // The index drops bracketed words. A literal cold-coffee equivalent may
      // be indexed as plain 커피, but its display name must still say iced coffee.
      if (!item && icedCoffeeNames.has(completeFoodName(name))) {
        const [wordOrder, indexedAsCoffee, generic] = await Promise.all([
          exact('커피 아이스'),
          exact('커피'),
          exact('커피', 'processed'),
        ]);
        if (!current()) break;
        item =
          rankCatalogDish(name, [...wordOrder, ...indexedAsCoffee]) ??
          genericLiquidCoffee(generic);
      }
      if (item) matches.set(key, item);
    }
    return matches;
  };
}
