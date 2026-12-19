import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  printedPackageMeasure,
  retailPackageQuantity,
} from './mealMenuRetailIdentity';

/** The winner can contain a legacy size suffix which contradicts its own
 * typed weight. Do not advertise that suffix or substitute the table weight.
 * Only the generated canonical name changes: raw observed/manual names stay. */
export function canonicalMealCatalogDisplay(
  food: NutritionReferenceFood,
  name: string,
) {
  if (food.kind !== 'processed' || !food.foodWeight) return name;
  const displayed = printedPackageMeasure(name);
  const weight = printedPackageMeasure(food.foodWeight);
  if (!displayed || !weight || weight.title.trim()) return name;
  const nameSize = retailPackageQuantity(displayed.amount);
  const weightSize = retailPackageQuantity(weight.amount);
  // A net mass and a capacity can both be true for the same package.
  if (!nameSize || !weightSize || nameSize.volume !== weightSize.volume)
    return name;
  return nameSize.value === weightSize.value
    ? name
    : displayed.title.trimEnd() || name;
}
