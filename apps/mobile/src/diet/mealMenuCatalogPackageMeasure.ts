import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { printedPackageMeasure } from './mealMenuCatalogPrintedIdentity';

/** Normalize literal package metadata only to compare labels. No amount or
 * nutrient in the selected food snapshot is filled from these measurements. */
function packageQuantity(amount: string) {
  const match = /^(\d+)(?:\.(\d+))?(ml|kg|g|l|밀리리터|그램)$/u.exec(amount);
  if (!match) return;
  const [, whole = '', fraction = '', unit] = match;
  // Preserve the accepted numeric domain, but never use a binary float for
  // equality or to apply the metric unit shift.
  const finite = Number(fraction ? whole + '.' + fraction : whole);
  if (!Number.isFinite(finite) || finite <= 0) return;
  const digits = (whole + fraction).replace(/^0+/u, '');
  const coefficient = digits.replace(/0+$/u, '');
  const unitShift = unit === 'kg' || unit === 'l' ? 3 : 0;
  const exponent =
    unitShift - fraction.length + digits.length - coefficient.length;
  return {
    value: coefficient + 'e' + exponent,
    volume: unit === 'ml' || unit === 'l' || unit === '밀리리터',
  };
}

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
  const nameSize = packageQuantity(displayed.amount);
  const weightSize = packageQuantity(weight.amount);
  // A net mass and a capacity can both be true for the same package.
  if (!nameSize || !weightSize || nameSize.volume !== weightSize.volume)
    return name;
  return nameSize.value === weightSize.value
    ? name
    : displayed.title.trimEnd() || name;
}
