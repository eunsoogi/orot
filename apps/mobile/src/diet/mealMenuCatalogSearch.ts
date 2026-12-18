import type { MealMenuItem } from '@orot/domain';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import type {
  NutritionReferenceFood,
  NutritionReferenceSearch,
} from '../nutritionReference/nutritionReferenceSearch';

export function mealMenuCatalogSearch(
  reference: Pick<NutritionReferenceSearch, 'search'>,
) {
  const search: NutritionReferenceSearch['search'] = (query, options) =>
    reference.search(query, options).catch(() => []);
  return async (query: string, manufacturer?: string) => {
    const ordinary = search(query, {
      limit: NUTRITION_REFERENCE_RESULT_LIMIT,
    });
    if (!manufacturer) return ordinary;
    // Keep the ordinary ordering first. A separate bounded page prevents
    // otherwise related rows from other producers exhausting discovery.
    const [regular, qualified] = await Promise.all([
      ordinary,
      search(query, { packagedManufacturer: manufacturer }),
    ]);
    return [...regular, ...qualified];
  };
}

/** Use the same bounded whole-query candidate discovery as Food Search.
 * One-letter contains would scan every category, and a dish-only page
 * concealed equally relevant raw and processed foods. New rows must still
 * pass the photo ranker's independent form, brand and variant checks. */
export async function mealMenuCatalogAlternatives(
  reference: Pick<ManualNutritionReferenceSearch, 'searchSimilar'>,
  search: ReturnType<typeof mealMenuCatalogSearch>,
  query: string,
  hints: readonly string[],
  keyword: readonly NutritionReferenceFood[],
  brand?: string,
): Promise<readonly NutritionReferenceFood[]> {
  const distinct = new Map<string, string>();
  for (const term of hints) {
    const key = foodSearchName(term);
    if (key.length >= 2) distinct.set(key, term);
  }
  const alternatives = await Promise.all([
    ...[...distinct.values()].map(term => search(term, brand)),
    reference
      .searchSimilar?.(query, {
        limit: NUTRITION_REFERENCE_RESULT_LIMIT,
        keyword,
      })
      .catch(() => []) ?? [],
  ]);
  return alternatives.flat();
}

export function genericLiquidCoffee(
  foods: readonly NutritionReferenceFood[],
  toItem: (food: NutritionReferenceFood) => MealMenuItem | undefined,
) {
  // The bundled generic liquid drink is a fallback reference for composition,
  // not an identification of cold preparation, recipe, brand or amount eaten.
  for (const food of foods) {
    if (
      food.kind !== 'processed' ||
      food.manufacturer !== null ||
      foodSearchName(food.name) !== '커피' ||
      food.representativeName === null ||
      foodSearchName(food.representativeName) !== '액상커피' ||
      food.category === null ||
      foodSearchName(food.category) !== '음료류'
    )
      continue;
    const item = toItem(food);
    if (item?.servingUnit === 'ml') return item;
  }
}

/** Narrow on the printed manufacturer and processed kind before paging; any
 * full page is still unresolved, and never evidence of a unique product. */
export function printedMealProductSearch(
  reference: Pick<NutritionReferenceSearch, 'search'>,
) {
  return (query: string, manufacturer?: string) =>
    reference.search(query, {
      kind: 'processed',
      limit: NUTRITION_REFERENCE_RESULT_LIMIT,
      ...(manufacturer ? { packagedManufacturer: manufacturer } : {}),
    });
}
