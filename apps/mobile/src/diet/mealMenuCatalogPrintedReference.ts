import type { MealMenuItem } from '@orot/domain';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';
import { matchesAutomaticFoodIdentity } from './mealMenuCatalogLabel';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import {
  matchesPrintedPackageAmount,
  printedLabelKey,
  printedManufacturerTitleKeys,
  withoutPrintedPackageWeight,
} from './mealMenuCatalogPrintedIdentity';

/** A claimed display title matches the exact structured producer and catalog
 * title. Only callers with current complete literal photo evidence may use it. */
export function isExactPrintedMakerTitle(
  food: NutritionReferenceFood,
  title: string,
) {
  const maker = printedManufacturerTitleKeys(food.manufacturer)[0];
  return (
    maker !== undefined &&
    maker + printedLabelKey(withoutPrintedPackageWeight(food.name)) ===
      printedLabelKey(withoutPrintedPackageWeight(title))
  );
}

/** Render only what the current complete photo already proved. Keep the
 * catalog object/serving unchanged; a vetted package weight is not a name. */
function verifiedPrintedReferenceName(
  food: NutritionReferenceFood,
  referenceName: string,
  recognized: string,
  groups: readonly MealPhotoPackageLabelGroup[],
): string {
  const lines = groups.flatMap(group =>
    group.complete
      ? group.lines.filter(line => matchesPrintedPackageAmount(line, food))
      : [],
  );
  if (
    isExactPrintedMakerTitle(food, recognized) &&
    lines.some(
      line =>
        printedLabelKey(withoutPrintedPackageWeight(line)) ===
        printedLabelKey(recognized),
    )
  )
    return recognized;
  const title = withoutPrintedPackageWeight(referenceName);
  if (
    title !== referenceName.normalize('NFKC') &&
    lines.some(line => {
      const withoutWeight = withoutPrintedPackageWeight(line);
      return (
        withoutWeight !== line.normalize('NFKC') &&
        (printedLabelKey(withoutWeight) === printedLabelKey(title) ||
          isExactPrintedMakerTitle(food, withoutWeight))
      );
    })
  )
    return title.trimEnd() || referenceName;
  return referenceName;
}

export function verifiedPrintedReferenceItem(
  food: NutritionReferenceFood | undefined,
  recognized: string,
  groups: readonly MealPhotoPackageLabelGroup[],
  toItem: (food: NutritionReferenceFood) => MealMenuItem | undefined,
) {
  const item = food && toItem(food);
  return item && food
    ? {
        ...item,
        name: verifiedPrintedReferenceName(food, item.name, recognized, groups),
      }
    : undefined;
}

export function matchesPrintedRecognitionAnchor(
  recognized: string,
  anchor: string,
  food: NutritionReferenceFood,
) {
  return (
    matchesAutomaticFoodIdentity(recognized, food) &&
    (isExactPrintedMakerTitle(food, recognized) ||
      (printedLabelKey(food.name).endsWith(anchor) &&
        catalogSimilarity(recognized, { ...food, manufacturer: null })))
  );
}
