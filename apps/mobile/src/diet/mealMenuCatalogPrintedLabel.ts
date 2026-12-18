import type { MealMenuItem } from '@orot/domain';
import { manualMenuItem } from './mealEdits';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { reviewPrintedProductClaim } from './mealMenuCatalogPrintedClaim';
import {
  exactPrintedIdentities,
  printedLabelKey as labelKey,
  sharePrintedCatalogReads,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { verifySinglePhotoPackage } from './mealMenuCatalogVerifySinglePhoto';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

type PrintedCatalogResult = NutritionReferenceFood | 'ambiguous' | undefined;
export type PrintedMealCatalogEvidence = {
  readonly groups: readonly MealPhotoPackageLabelGroup[];
  readonly admittedPhotoIds?: readonly string[];
  readonly withhold: (nameKey: string, scope?: 'package-only') => void;
  readonly deferredPackageChecks?: ReadonlySet<string>;
};
/** Inspect all admitted photos before consulting the catalog. Never assemble
 * separate printed lines into an apparent product or treat incomplete OCR as
 * evidence that only the first inspected label existed. */
type PrintedLabel = {
  readonly label: string;
  readonly refines: boolean;
};

function printedLabelForFood(
  anchor: string,
  groups: readonly MealPhotoPackageLabelGroup[],
): PrintedLabel | 'ambiguous' | undefined {
  const labels = new Map<string, { label: string; direct: boolean }>();
  let exact: string | undefined;
  for (const group of groups) {
    for (const line of group.lines) {
      const key = labelKey(line);
      const direct = key.length > anchor.length && key.endsWith(anchor);
      const head = labelKey(withoutPrintedPackageWeight(line));
      const kindWithPrintedSize = key !== head && head.endsWith(anchor);
      if (key === anchor) exact ??= line;
      else if (direct || kindWithPrintedSize)
        labels.set(key, { label: line, direct });
    }
  }
  if (!labels.size && !exact) return;
  if (labels.size > 1 || groups.some(group => !group.complete))
    return 'ambiguous';
  if (!labels.size && exact) {
    // An OCR echo does not itself prove a product. It still requires checking
    // distinct exact official SKUs before ordinary ranking can select one.
    return { label: exact, refines: false };
  }
  const candidate = labels.values().next().value!;
  // Printed weight can warn of a rival; don't infer a serving from it.
  return candidate.direct
    ? { label: candidate.label, refines: true }
    : 'ambiguous';
}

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
  const result = await exactPrintedIdentities(
    printed.label,
    search,
    current,
    anchor.length,
  );
  if (!current()) return;
  // An unavailable or full page cannot prove one official product.
  if (!result?.complete) return 'ambiguous';
  if (!printed.refines && confirmedClaim && result.matches.size > 1)
    return 'ambiguous';
  const candidates = [...result.matches.values()].filter(
    food =>
      labelKey(food.name).endsWith(anchor) &&
      catalogSimilarity(recognized, { ...food, manufacturer: null }),
  );
  if (candidates.length > 1) return 'ambiguous';
  // A plain OCR echo is not a claimed product. An exact visible maker +
  // title confirming the product claim can retain only its one proven SKU.
  return printed.refines || confirmedClaim ? candidates[0] : undefined;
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
        const verified = correction.sku && toItem(correction.sku);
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
    // A noncontradictory but unevidenced hint keeps the existing lookup;
    // a matching printed claim also checks for distinct official packages.
    if (hint && claim !== 'matching') continue;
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
    const item = food && toItem(food);
    if (item) matches.set(keyForName(name), item);
  }
  return matches;
}
