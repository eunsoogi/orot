import {
  NUTRITION_REFERENCE_NUTRIENT_KEYS,
  type NutritionReferenceFood,
} from '../nutritionReference/nutritionReferenceSearch';

import { canonicalRetailTypography } from './mealMenuRetailIdentity';

export const comparablePrintedLabelField = (value: string | null) =>
  value?.normalize('NFKC').replace(/\s+/gu, '').toLowerCase() ?? null;

/** Ignore dotted Latin initials and intra-word apostrophes, not product signs
 * or measures. This is narrower than the candidate-search normalization. */
export function printedRetailTitleKey(name: string): string {
  const letters = canonicalRetailTypography(name)
    .replace(
      /(^|[^a-z])((?:[a-z]\s*\.\s*){2,6}[a-z]?\.?)(?![a-z])/giu,
      (_, prefix: string, initials: string) =>
        prefix + initials.replace(/\./gu, ''),
    )
    .replace(/([a-z])['’](?=[a-z])/giu, '$1');
  return comparablePrintedLabelField(letters) ?? '';
}

const printedProductMark = /[+.,-]/u;
const digits = /[0-9]/u;

/** Indexes ignore punctuation, but arithmetic marks and decimal codes can
 * distinguish retail products even when the same cover text or size agrees. */
function markedTitle(value: string): string {
  const characters = [...canonicalRetailTypography(value).toLowerCase()];
  return characters
    .filter(
      (character, index) =>
        /[\p{L}\p{N}+-]/u.test(character) ||
        (/[.,]/u.test(character) &&
          digits.test(characters[index - 1] ?? '') &&
          digits.test(characters[index + 1] ?? '')),
    )
    .join('');
}

export function conflictsPrintedProductSigns(
  shown: string,
  name: string,
  manufacturer?: string | null,
): boolean {
  const observed = markedTitle(shown);
  const withoutMarks = (value: string) => value.replace(/[+.,-]/gu, '');
  const anchor = withoutMarks(observed);
  if (!anchor) return false;
  const offered = markedTitle(name);
  const maker = manufacturer ? markedTitle(manufacturer) : '';
  const forms = maker
    ? [
        offered,
        maker + offered,
        ...(offered.startsWith(maker) ? [offered.slice(maker.length)] : []),
      ]
    : [offered];
  return forms.some(form => {
    if (!withoutMarks(form).startsWith(anchor)) return false;
    // Compare marks inside the same recognized anchor, without treating a
    // quiet catalog suffix such as "drink" as part of that identity.
    let length = 0;
    let end = 0;
    for (const character of form) {
      if (!printedProductMark.test(character)) {
        if (length === anchor.length) break;
        length += character.length;
      }
      end += character.length;
    }
    return observed !== form.slice(0, end);
  });
}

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

/** A fully attested retail cohort can disagree on whether fiber was reported,
 * not what was measured. Keep the chosen row and its missing or known value
 * intact; reconcile neither the reference measures nor the nutrient payload. */
export function compatibleVerifiedRetailFiber(
  foods: readonly NutritionReferenceFood[],
) {
  const [first] = foods;
  if (
    !first ||
    first.kind !== 'processed' ||
    !first.foodWeight ||
    !first.servingReference ||
    !first.nutrientBasis
  )
    return false;
  const title = printedRetailTitleKey(first.name);
  let known: number | undefined;
  for (const food of foods) {
    if (
      food.kind !== first.kind ||
      food.dataVersion !== first.dataVersion ||
      printedRetailTitleKey(food.name) !== title ||
      !samePrintedServingMeasures(food, first) ||
      NUTRITION_REFERENCE_NUTRIENT_KEYS.some(
        key => key !== 'fiberG' && food.nutrients[key] !== first.nutrients[key],
      )
    )
      return false;
    const value = food.nutrients.fiberG;
    if (value !== null) {
      if (known !== undefined && known !== value) return false;
      known = value;
    }
  }
  return true;
}
