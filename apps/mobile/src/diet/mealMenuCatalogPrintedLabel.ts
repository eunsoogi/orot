import type { MealMenuItem } from '@orot/domain';
import { manualMenuItem } from './mealEdits';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { reviewPrintedProductClaim } from './mealMenuCatalogPrintedClaim';
import {
  exactPrintedIdentities,
  matchesPrintedPackageAmount,
  printedLabelKey as labelKey,
  mostSimilarCompatiblePrintedProduct,
  sharePrintedCatalogReads,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import {
  isExactPrintedMakerTitle,
  verifiedPrintedReferenceItem,
  verifySinglePhotoPackage,
} from './mealMenuCatalogVerifySinglePhoto';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import {
  resolveDetachedModelBrand,
  printedLabelForFood,
  type PrintedMealCatalogEvidence,
} from './mealMenuCatalogPrintedEvidence';

type PrintedCatalogResult = NutritionReferenceFood | 'ambiguous' | undefined;
async function uniqueMealProductFromPrintedLabel(
  recognized: string,
  evidence: PrintedMealCatalogEvidence,
  search: SearchPrintedProduct,
  current: () => boolean,
  confirmedClaim: boolean,
): Promise<PrintedCatalogResult> {
  const anchor = labelKey(recognized);
  if (anchor.length < 2 || !current()) return;
  const printed = printedLabelForFood(anchor, evidence.groups);
  if (!printed || printed === 'ambiguous') return printed;
  // A confirmed manufacturer can be indexed separately from its product.
  const minimumLength = confirmedClaim ? 2 : anchor.length;
  const lookup = (label: string) =>
    exactPrintedIdentities(label, search, current, minimumLength);
  const result = await lookup(
    printed.measured
      ? withoutPrintedPackageWeight(printed.label)
      : printed.label,
  );
  if (!current()) return;
  // An unavailable or full page cannot prove one official product.
  if (!result?.complete) return 'ambiguous';
  const matchesAnchor = (food: NutritionReferenceFood) =>
    isExactPrintedMakerTitle(food, recognized) ||
    (labelKey(food.name).endsWith(anchor) &&
      catalogSimilarity(recognized, { ...food, manufacturer: null }));
  if (printed.measured) {
    // Official rows can store weight in the title or only in package metadata.
    const literal = await lookup(printed.label);
    if (!current()) return;
    if (!literal?.complete) return 'ambiguous';
    const products = new Map([...result.matches, ...literal.matches]);
    const eligible = [...products.values()].filter(food =>
      matchesPrintedPackageAmount(printed.label, food),
    );
    const scored = eligible
      .map(food => ({
        original: food,
        comparable: { ...food, name: withoutPrintedPackageWeight(food.name) },
      }))
      .filter(({ comparable }) => matchesAnchor(comparable));
    if (scored.length === 1) return scored[0]?.original;
    const best = mostSimilarCompatiblePrintedProduct(
      recognized,
      scored.map(({ comparable }) => comparable),
      printed.label,
    );
    // Selection retains the original catalogue row; display is resolved separately.
    return (
      scored.find(({ comparable }) => comparable === best)?.original ??
      'ambiguous'
    );
  }
  const candidates = [...result.matches.values()].filter(matchesAnchor);
  let best: NutritionReferenceFood | undefined = candidates[0];
  if (
    candidates.length > 1 ||
    (confirmedClaim && !printed.refines && result.matches.size > 1)
  ) {
    best =
      candidates.length === result.matches.size
        ? mostSimilarCompatiblePrintedProduct(
            recognized,
            candidates,
            printed.label,
          )
        : undefined;
    if (!best) return 'ambiguous';
  }
  // A plain OCR echo can corroborate compatibility, but ordinary ranking
  // still owns the choice when no package claim is confirmed.
  return printed.refines ||
    confirmedClaim ||
    (best && isExactPrintedMakerTitle(best, recognized))
    ? best
    : undefined;
}

/** Verify visual claims before model hints, ordinary matching or history
 * can attach nutrition. No local label changes a manually recorded item. */
export async function printedMealCatalog(
  names: readonly string[],
  hints: Readonly<Record<string, string>> | undefined,
  evidence: PrintedMealCatalogEvidence,
  current: () => boolean,
  search: SearchPrintedProduct,
  toItem: (food: NutritionReferenceFood) => MealMenuItem | undefined,
  keyForName: (name: string) => string,
): Promise<ReadonlyMap<string, MealMenuItem>> {
  const matches = new Map<string, MealMenuItem>();
  const localSearch = sharePrintedCatalogReads(search);
  for (const name of names) {
    if (!current()) break;
    const hint = Object.hasOwn(hints ?? {}, name) ? hints?.[name] : undefined;
    const correction = evidence.admittedPhotoIds
      ? await verifySinglePhotoPackage(
          name,
          hint,
          evidence.admittedPhotoIds,
          evidence.groups,
          localSearch,
          current,
          names.length === 1,
        )
      : undefined;
    if (!current()) break;
    if (correction && correction !== 'matching') {
      if (correction === 'withhold') evidence.withhold(keyForName(name));
      else if (correction === 'catalog-package-unverified')
        evidence.withhold(keyForName(name), 'package-only');
      else {
        const verified = verifiedPrintedReferenceItem(
          correction.sku,
          name,
          evidence.groups,
          toItem,
        );
        matches.set(
          keyForName(name),
          verified ?? manualMenuItem(correction.name),
        );
      }
      continue;
    }
    const unrelatedLabels = new Set<string>();
    const claim = await reviewPrintedProductClaim(
      name,
      hint,
      evidence.groups,
      localSearch,
      current,
      unrelatedLabels,
    );
    if (!current()) break;
    if (claim === 'ambiguous') {
      evidence.withhold(keyForName(name));
      continue;
    }
    if (hint && claim !== 'matching') {
      const supported = await resolveDetachedModelBrand(
        name,
        hint,
        evidence,
        localSearch,
        current,
      );
      if (!current()) break;
      if (!supported) continue;
      const key = keyForName(name);
      const item = supported === 'ambiguous' ? undefined : toItem(supported);
      if (item) matches.set(key, item);
      else evidence.withhold(key);
      continue;
    }
    const relevant = unrelatedLabels.size
      ? {
          ...evidence,
          groups: evidence.groups.map(group => ({
            ...group,
            lines: group.lines.filter(
              line =>
                !unrelatedLabels.has(
                  labelKey(withoutPrintedPackageWeight(line)),
                ),
            ),
          })),
        }
      : evidence;
    const food = await uniqueMealProductFromPrintedLabel(
      name,
      relevant,
      localSearch,
      current,
      correction === 'matching' ||
        (claim === 'matching' &&
          Boolean(hint?.includes(productLabelHintSeparator))),
    );
    if (!current()) break;
    if (food === 'ambiguous') {
      evidence.withhold(keyForName(name));
      continue;
    }
    const item = verifiedPrintedReferenceItem(
      food,
      name,
      relevant.groups,
      toItem,
    );
    if (item) matches.set(keyForName(name), item);
  }
  return matches;
}
