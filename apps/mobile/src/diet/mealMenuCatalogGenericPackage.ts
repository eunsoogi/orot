import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  exactPrintedIdentities,
  printedLabelKey,
  printedPackageMeasure,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import {
  choosePrintedPackageCandidate,
  exactMeasuredPrintedPackage,
  namedPackageLabel,
  printedPackageCandidate,
} from './mealMenuCatalogPrintedPackageLookup';
import { printedFoodClass } from './mealMenuCatalogPrintedClass';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

// Bounded dairy slot: neither a different category nor merely similar food
// names can authorize replacing a generic detection.
const dairyCategory =
  /^(?:유가공품(?:류)?|유제품(?:류)?|우유및유제품(?:류)?)$/u;
const genericDairy = /^(?:우유|요구르트|요거트|milk|yogh?urt)$/u;
const dairyProduct = /(?:우유|요구르트|요거트|milk|yogh?urt)$/u;

export async function verifyGenericDairyPackage(
  recognized: string,
  asserted: readonly NutritionReferenceFood[],
  group: MealPhotoPackageLabelGroup,
  search: SearchPrintedProduct,
  current: () => boolean,
) {
  const requested = printedLabelKey(recognized);
  if (!genericDairy.test(requested) || !asserted.length) return;
  const category = printedLabelKey(asserted[0]?.category ?? '');
  if (
    !dairyCategory.test(category) ||
    asserted.some(
      row =>
        row.manufacturer !== null ||
        printedLabelKey(row.name) !== requested ||
        printedLabelKey(row.category ?? '') !== category,
    )
  )
    return;

  // A complete receipt is not a spatial witness. Only one literal,
  // independently resolved title (duplicate identical reads allowed) may win.
  const lines = new Map(group.lines.map(line => [printedLabelKey(line), line]));
  if (lines.size !== 1) return;
  const label = lines.values().next().value;
  if (
    !label ||
    printedLabelKey(withoutPrintedPackageWeight(label)) === requested
  )
    return;
  const measured = Boolean(printedPackageMeasure(label));
  const observed = measured
    ? await exactMeasuredPrintedPackage(label, search, current)
    : await exactPrintedIdentities(label, search, current);
  if (!current() || !observed || ('complete' in observed && !observed.complete))
    return;
  const exact = [...observed.matches.values()];
  if (
    !exact.length ||
    exact.some(
      row =>
        !namedPackageLabel(label, row) ||
        printedLabelKey(row.category ?? '') !== category ||
        !dairyProduct.test(printedFoodClass(row).words.join('')),
    )
  )
    return;
  const name = withoutPrintedPackageWeight(label).trim();
  const sku = choosePrintedPackageCandidate(
    name,
    exact.map(row => printedPackageCandidate(row, measured)),
    label,
    exact.length === 1 ? 'verified-package' : 'verified-maker-title',
  );
  // Verified retail wording can outlive an unresolved nutrition reference.
  // Do not fall back to the contradicted generic food's nutrients.
  return { name, sku, literal: true as const };
}
