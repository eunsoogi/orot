import {
  NUTRITION_REFERENCE_NUTRIENT_KEYS,
  type NutritionReferenceFood,
} from '../nutritionReference/nutritionReferenceSearch';

export const comparablePrintedLabelField = (value: string | null) =>
  value?.normalize('NFKC').replace(/\s+/gu, '').toLowerCase() ?? null;

/** Compare official source measures, not rounded or scaled servings. */
export function samePrintedServingMeasures(
  left: NutritionReferenceFood,
  right: NutritionReferenceFood,
) {
  return (['foodWeight', 'servingReference', 'nutrientBasis'] as const).every(
    field =>
      comparablePrintedLabelField(left[field]) ===
      comparablePrintedLabelField(right[field]),
  );
}

/** Unknown and measured zero are different public nutrition facts. */
export function samePrintedNutrientValues(
  left: NutritionReferenceFood,
  right: NutritionReferenceFood,
) {
  return NUTRITION_REFERENCE_NUTRIENT_KEYS.every(
    key => left.nutrients[key] === right.nutrients[key],
  );
}

/** Equally ranked references can be exchanged only when their actual facts
 * agree. Neither producer order nor the rounded display can decide. */
export function samePrintedReferenceFacts(
  left: NutritionReferenceFood,
  right: NutritionReferenceFood,
) {
  return (
    left.kind === right.kind &&
    left.dataVersion === right.dataVersion &&
    samePrintedServingMeasures(left, right) &&
    samePrintedNutrientValues(left, right)
  );
}
