import type { DeferredPackageCheck } from './mealMenuCatalogPrintedEvidence';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { verifyGenericDairyPackage } from './mealMenuCatalogGenericPackage';
import {
  canonicalSnackSpellingMatch,
  measuredSnackSpellingCorrection,
} from './mealMenuCatalogPrintedSnackAlias';
import {
  comparePrintedFoodClasses,
  printedFoodClass,
} from './mealMenuCatalogPrintedClass';
import {
  exactPrintedIdentities,
  printedFoodIdentity,
  printedLabelKey,
  printedPackageMeasure,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { printedRetailTitleKey } from './mealMenuCatalogPrintedNutrition';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';
import {
  choosePrintedPackageCandidate,
  exactMeasuredPrintedPackage,
  exactNamedTitleWithoutSize,
  namedPackageLabel,
  printedPackageCandidate,
} from './mealMenuCatalogPrintedPackageLookup';

/** Deferred local verification affects only candidates that would attach
 * official nutrition to a claimed maker-bearing package. */
export function isUnverifiedPackageLink(
  food: NutritionReferenceFood,
  names: readonly string[],
  brand?: string,
  scope?: DeferredPackageCheck,
) {
  if (scope === 'bare-identity')
    return (
      food.manufacturer !== null ||
      printedLabelKey(food.name) !== printedLabelKey(names.at(-1) ?? '')
    );
  return (
    food.kind === 'processed' &&
    (Boolean(brand) || names.some(name => namedPackageLabel(name, food)))
  );
}

type PackageCorrection =
  | {
      readonly name: string;
      readonly sku?: NutritionReferenceFood;
      readonly literal?: true;
    }
  | 'withhold'
  | 'matching'
  | 'catalog-package-unverified'
  | undefined;

/** Separately prove whether a branded catalog assertion can supply nutrition
 * and whether there is authority to replace it. Only one fully inspected image
 * may replace one recognition; an incomplete receipt proves neither identity. */
export async function verifySinglePhotoPackage(
  recognized: string,
  hint: string | undefined,
  admitted: readonly string[],
  groups: readonly MealPhotoPackageLabelGroup[],
  search: SearchPrintedProduct,
  current: () => boolean,
  canReplace: boolean,
  detectedNames?: readonly string[],
): Promise<PackageCorrection> {
  if (!current() || !admitted.length) return;
  const hasUsableCoverage =
    groups.length === admitted.length &&
    groups.every(
      (group, index) => group.complete && group.photoId === admitted[index],
    ) &&
    groups.some(group => group.lines.length > 0);
  if (!canReplace && admitted.length !== 1 && hasUsableCoverage) return;
  const uncertain = canReplace ? 'withhold' : undefined;
  const parts = hint?.split(productLabelHintSeparator);
  const request = parts?.at(0) ?? recognized;
  const declaredProducer = parts?.at(1);
  const alias =
    hasUsableCoverage &&
    admitted.length === 1 &&
    canonicalSnackSpellingMatch(
      recognized,
      detectedNames ?? (canReplace ? [recognized] : []),
    );
  if (alias) {
    const corrected = await measuredSnackSpellingCorrection({
      recognized,
      request,
      producer: declaredProducer,
      lines: groups[0]!.lines,
      sameFamily: alias,
      search,
      current,
    });
    if (!current()) return;
    if (corrected) return corrected;
  }
  const title =
    declaredProducer &&
    !printedLabelKey(request).startsWith(printedLabelKey(declaredProducer))
      ? declaredProducer + ' ' + request
      : request;
  const shown = printedLabelKey(title);
  const asserted = await exactPrintedIdentities(
    title,
    search,
    current,
    2,
    declaredProducer,
  );
  if (!current()) return;
  // Without a first exact read we cannot tell a true maker-bearing title
  // from an ordinary food. Keep this distinction until ordinary rows arrive.
  if (!asserted)
    return !canReplace && !hasUsableCoverage
      ? 'catalog-package-unverified'
      : uncertain;
  const assertedProducts = [...asserted.matches.values()];
  if (!assertedProducts.some(food => namedPackageLabel(title, food))) {
    if (
      !canReplace ||
      !hasUsableCoverage ||
      admitted.length !== 1 ||
      declaredProducer ||
      printedLabelKey(request) !== printedLabelKey(recognized) ||
      !asserted.complete
    )
      return;
    return verifyGenericDairyPackage(
      recognized,
      assertedProducts,
      groups[0]!,
      search,
      current,
    );
  }
  // Only an independently recognized package enters this fence. Missing,
  // empty or partial reads cannot affirm it even if this batch could not
  // substitute a different SKU. Generic meal names still rank normally.
  if (!hasUsableCoverage) return 'withhold';
  if (!asserted.complete) return uncertain;

  const assertedIds = new Set(assertedProducts.map(printedFoodIdentity));
  const found = new Map<string, NutritionReferenceFood>();
  const labels = new Map<string, string>();
  for (const group of groups)
    for (const label of group.lines) labels.set(printedLabelKey(label), label);
  // The current route already knows how to retain a confirmed original and
  // decline same-form rivals. Never substitute another item in that situation.
  if (
    labels.has(shown) ||
    [...labels.values()].some(
      label => printedLabelKey(withoutPrintedPackageWeight(label)) === shown,
    )
  )
    return canReplace ? 'matching' : undefined;
  const oneLiteralLabel =
    canReplace &&
    admitted.length === 1 &&
    new Set(groups[0]!.lines.map(printedRetailTitleKey)).size === 1;
  const assertedClasses = assertedProducts.map(printedFoodClass);
  const isDifferent = (food: NutritionReferenceFood) =>
    assertedClasses.every(
      claim =>
        comparePrintedFoodClasses(claim, printedFoodClass(food)) ===
        'unrelated',
    );
  const measuredLabels = new Map<string, string>();
  let qualified = false;
  for (const label of labels.values()) {
    const measured = printedPackageMeasure(label);
    const visible = measured
      ? await exactMeasuredPrintedPackage(label, search, current)
      : await exactPrintedIdentities(label, search, current);
    if (!current()) return;
    if (!visible || ('complete' in visible && !visible.complete))
      return uncertain;
    if (oneLiteralLabel && 'titleMatches' in visible && !visible.matches.size) {
      const name = exactNamedTitleWithoutSize(
        label,
        [...visible.titleMatches.values()],
        food =>
          !assertedIds.has(printedFoodIdentity(food)) && isDifferent(food),
      );
      if (name) return { name, literal: true };
    }
    if (visible.matches.size && measured?.amount)
      measuredLabels.set(measured.amount, label);
    // Each entry was matched in this one literal package. A separated maker
    // line or a producer printed on a different product cannot corroborate it.
    for (const [identity, food] of visible.matches) {
      found.set(identity, food);
      if (namedPackageLabel(label, food)) qualified = true;
    }
  }
  if ([...assertedIds].some(id => found.has(id))) return;
  if (admitted.length !== 1 || !found.size) return uncertain;

  const products = [...found.values()];
  if (!qualified) return uncertain;
  if (products.some(food => !isDifferent(food))) return uncertain;
  // Different confirmed products can disprove an unsupported link without
  // being uniquely attributable to an individual detected item.
  if (!canReplace) return 'withhold';
  const measured = measuredLabels.size > 0;
  const candidates = products.map(food =>
    printedPackageCandidate(food, measured),
  );
  const names = candidates.map(({ comparable }) => comparable.name.trim());
  if (new Set(names.map(printedLabelKey)).size !== 1) return 'withhold';
  const name = names.sort()[0]!;
  // A physical disagreement still proves the retail title, not which SKU to use.
  if (measuredLabels.size > 1) return { name };
  const label = measuredLabels.values().next().value ?? name;
  return {
    name,
    sku: choosePrintedPackageCandidate(
      name,
      candidates,
      label,
      'verified-package',
    ),
  };
}
