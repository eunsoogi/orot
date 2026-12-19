import type { MealMenuItem } from '@orot/domain';
import { manualMenuItem } from './mealEdits';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { reviewPrintedProductClaim } from './mealMenuCatalogPrintedClaim';
import {
  exactPrintedIdentities,
  printedLabelKey as labelKey,
  mostSimilarCompatiblePrintedProduct,
  sharePrintedCatalogReads,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { verifySinglePhotoPackage } from './mealMenuCatalogVerifySinglePhoto';
import {
  isExactPrintedMakerTitle,
  matchesPrintedRecognitionAnchor,
  verifiedPrintedReferenceItem,
} from './mealMenuCatalogPrintedReference';
import {
  choosePrintedPackageCandidate,
  exactMeasuredPrintedPackage,
  namedPackageLabel,
  printedPackageCandidate,
  printedMakerCandidateQualifier,
} from './mealMenuCatalogPrintedPackageLookup';
import {
  resolveDetachedModelBrand,
  printedLabelForFood,
  barePrintFallback,
  type PrintedMealCatalogEvidence,
} from './mealMenuCatalogPrintedEvidence';

type PrintedCatalogResult =
  NutritionReferenceFood | 'ambiguous' | 'bare-identity' | undefined;
async function uniqueMealProductFromPrintedLabel(
  recognized: string,
  evidence: PrintedMealCatalogEvidence,
  search: SearchPrintedProduct,
  current: () => boolean,
  confirmedClaim: boolean,
  claimedMaker: Parameters<typeof printedMakerCandidateQualifier>[2],
): Promise<PrintedCatalogResult> {
  const anchor = labelKey(recognized);
  if (anchor.length < 2 || !current()) return;
  const printed = printedLabelForFood(anchor, evidence.groups);
  if (!printed || printed === 'ambiguous') return printed;
  const minimumLength = confirmedClaim ? 2 : anchor.length;
  const matchesAnchor = (food: NutritionReferenceFood) =>
    matchesPrintedRecognitionAnchor(recognized, anchor, food);
  const qualify = printedMakerCandidateQualifier(
    printed.label,
    confirmedClaim,
    claimedMaker,
  );
  // An unqualified bare echo still belongs to ordinary catalog ranking.
  const authority = (foods: readonly NutritionReferenceFood[]) =>
    foods.some(food => namedPackageLabel(printed.label, food))
      ? ('verified-package' as const)
      : undefined;
  if (printed.measured) {
    const measured = await exactMeasuredPrintedPackage(
      printed.label,
      search,
      current,
      minimumLength,
    );
    if (!current()) return;
    if (!measured) return 'ambiguous';
    const candidates = [...measured.matches.values()]
      .map(food => printedPackageCandidate(food, true))
      .filter(({ comparable }) => matchesAnchor(comparable));
    const qualified = qualify(candidates, item => item.original);
    if (!qualified) return 'ambiguous';
    return (
      choosePrintedPackageCandidate(
        recognized,
        qualified.rows,
        printed.label,
        qualified.verified ||
          authority(candidates.map(item => item.comparable)),
      ) ?? 'ambiguous'
    );
  }
  const result = await exactPrintedIdentities(
    printed.label,
    search,
    current,
    minimumLength,
  );
  if (!current()) return;
  // An unavailable or full page cannot prove one official product.
  if (!result?.complete) return 'ambiguous';
  const candidates = [...result.matches.values()].filter(matchesAnchor);
  const qualified = qualify(candidates, food => food);
  if (!qualified) return 'ambiguous';
  if (qualified.verified)
    return (
      mostSimilarCompatiblePrintedProduct(
        recognized,
        qualified.rows,
        printed.label,
        qualified.verified,
      ) ?? 'ambiguous'
    );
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
            authority(candidates),
          )
        : undefined;
    if (!best) return 'ambiguous';
  }
  return printed.refines ||
    confirmedClaim ||
    (best && isExactPrintedMakerTitle(best, recognized))
    ? best
    : barePrintFallback(best, printed.label, evidence, search, current);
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
          names,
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
          correction.literal ? correction.name : name,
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
    const [claimedTitle, maker] = hint?.split(productLabelHintSeparator) ?? [];
    const confirmed = claim === 'matching' && Boolean(maker);
    const food = await uniqueMealProductFromPrintedLabel(
      confirmed ? (claimedTitle ?? name) : name,
      relevant,
      localSearch,
      current,
      correction === 'matching' || confirmed,
      {
        name: maker,
        complete: claim === 'matching',
      },
    );
    if (!current()) break;
    if (typeof food === 'string') {
      const scope = food === 'ambiguous' ? undefined : food;
      evidence.withhold(keyForName(name), scope);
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
