import { foodSearchName } from '../nutritionReference/foodSearchName';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceSearch } from '../nutritionReference/nutritionReferenceSearch';

export function mealMenuCatalogSearch(
  reference: Pick<NutritionReferenceSearch, 'search'>,
) {
  const search: NutritionReferenceSearch['search'] = (query, options) =>
    reference.search(query, options).catch(() => []);
  return async (query: string, shortHint = false, manufacturer?: string) => {
    const ordinary = search(query, {
      ...(shortHint && /^[가-힣]$/u.test(foodSearchName(query))
        ? { kind: 'dish' as const }
        : {}),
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
