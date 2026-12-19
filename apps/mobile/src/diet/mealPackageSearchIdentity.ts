import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  printedLabelForFood,
  type PrintedMealCatalogEvidence,
} from './mealMenuCatalogPrintedEvidence';
import {
  matchesExactPrintedLabel,
  matchesPrintedPackageAmount,
  printedFoodPackageAmount,
  printedLabelKey,
  withoutPrintedPackageWeight,
} from './mealMenuCatalogPrintedIdentity';
import { retainsPrintedProductMarks } from './mealMenuCatalogPrintedNutrition';
import {
  printedPackageMeasure,
  printedPackageQuantityKey,
} from './mealMenuRetailIdentity';

/** A separated retail measure stays ranking context, not consumed amount.
 * Do not split a contiguous product token or a decimal code. */
export function mealPackageSearchInput(query: string) {
  const literal = query.normalize('NFKC').trim();
  const measured = printedPackageMeasure(literal);
  if (
    !measured?.title.trim() ||
    !/^[\s(]/u.test(literal.slice(measured.title.length))
  )
    return { title: query };
  return {
    title: measured.title.trim(),
    label: literal,
    amount: measured.amount,
  };
}

/** Only this run's complete local photo receipt can support a package size.
 * A model name/amount, incomplete photo, or several possible labels is not
 * authority to distinguish the otherwise equally similar catalog variants. */
export function ownedMealPackageQuery(
  recognized: string,
  evidence: PrintedMealCatalogEvidence | undefined,
  current: () => boolean,
): string | undefined {
  if (!evidence || evidence.signal?.aborted || !current()) return;
  const { admittedPhotoIds: ids, groups } = evidence;
  if (
    !ids?.length ||
    ids.length !== groups.length ||
    groups.some(
      (group, index) => !group.complete || group.photoId !== ids[index],
    )
  )
    return;
  const anchor = printedLabelKey(recognized);
  if (anchor.length < 2) return;
  const printed = printedLabelForFood(anchor, groups, {
    equivalentMeasuredTie: true,
  });
  if (!printed || printed === 'ambiguous' || !printed.measured) return;
  const measured = printedPackageMeasure(printed.label);
  return measured && measured.title.trim()
    ? measured.title.trimEnd() + ' ' + measured.amount
    : undefined;
}

export function packageTitleMatches(
  title: string,
  food: NutritionReferenceFood,
) {
  const name = withoutPrintedPackageWeight(food.name);
  return (
    retainsPrintedProductMarks(title, name) &&
    matchesExactPrintedLabel({ ...food, name }, printedLabelKey(title))
  );
}

export function packageSizeMatches(
  label: string,
  food: NutritionReferenceFood,
) {
  if (matchesPrintedPackageAmount(label, food)) return true;
  const requested = printedPackageMeasure(label)?.amount;
  const offered = printedFoodPackageAmount(food);
  const quantity = requested && printedPackageQuantityKey(requested);
  return Boolean(
    quantity && offered && quantity === printedPackageQuantityKey(offered),
  );
}
