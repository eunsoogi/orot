import { mealProductKey } from './mealMenuCatalogLabel';
import {
  conflictsPrintedProductSigns,
  retainsPrintedProductMarks,
} from './mealMenuCatalogPrintedNutrition';

/** A literal sign survives an existing exact whole-title alias, too.
 * This protects observed identity only; it never judges the All result. */
export function conflictsObservedMealProductSigns(
  observed: string,
  catalog: string,
  maker?: string | null,
) {
  const known = mealProductKey(observed);
  return (
    conflictsPrintedProductSigns(observed, catalog, maker) ||
    (known.length > 0 &&
      known === mealProductKey(catalog) &&
      !retainsPrintedProductMarks(observed, catalog))
  );
}
