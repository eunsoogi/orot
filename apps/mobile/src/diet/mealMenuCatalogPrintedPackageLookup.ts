import type { PrintedMealCatalogEvidence } from './mealMenuCatalogPrintedEvidence';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  exactPrintedIdentities,
  matchesPrintedPackageAmount,
  mostSimilarCompatiblePrintedProduct,
  printedLabelKey,
  printedLabelWords,
  printedManufacturer,
  printedManufacturerTitleKeys,
  printedPackageMeasure,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';

/** Confirm that a literal catalog-matching line also names a known maker. */
export function namedPackageLabel(label: string, food: NutritionReferenceFood) {
  const makers = printedManufacturerTitleKeys(food.manufacturer);
  const shown = printedLabelKey(label);
  if (
    makers.some(maker => shown.length > maker.length && shown.startsWith(maker))
  )
    return true;
  // A canonical retail title can shorten the registered company name.
  // This identifies a package *title*, never a producer alias or an SKU.
  const words = printedLabelWords(food.name);
  const retail = printedLabelKey(words[0] ?? '');
  return (
    words.length > 1 &&
    retail.length >= 3 &&
    makers.some(maker => maker.startsWith(retail)) &&
    shown.startsWith(retail)
  );
}

/** Each bounded lookup relies on one complete admitted label. A size can be
 * in the official title or separate weight metadata, but neither lookup
 * supplies a product unless the actual reference matches that size. A literal
 * official title can prove its own measure when separate weight is absent; an
 * explicit conflicting weight is never replaced by title or serving size. */
export async function exactMeasuredPrintedPackage(
  label: string,
  search: SearchPrintedProduct,
  current: () => boolean,
  minimumLength = 2,
) {
  const measure = printedPackageMeasure(label);
  if (!measure) return;
  const lookup = (title: string) =>
    exactPrintedIdentities(title, search, current, minimumLength);
  const title = await lookup(measure.title);
  if (!current() || !title?.complete) return;
  const literal = await lookup(label);
  if (!current() || !literal?.complete) return;
  const entries = new Map([...title.matches, ...literal.matches]);
  const matches = new Map(
    [...entries].filter(([, food]) => matchesPrintedPackageAmount(label, food)),
  );
  return { matches, amount: measure.amount };
}

export const printedPackageCandidate = (
  original: NutritionReferenceFood,
  measured: boolean,
) => ({
  original,
  comparable: measured
    ? { ...original, name: withoutPrintedPackageWeight(original.name) }
    : original,
});

/** Measure stripping is for ranking only; retain the official stored reference. */
export function choosePrintedPackageCandidate(
  recognized: string,
  candidates: readonly ReturnType<typeof printedPackageCandidate>[],
  label: string,
  authority?: Parameters<typeof mostSimilarCompatiblePrintedProduct>[3],
  permitsMissingFiber?: (food: NutritionReferenceFood) => boolean,
) {
  // Recheck the amount on the original row, before the score-only title
  // projection removes literal package fields. Do not synthesize metadata.
  const compatible = candidates.filter(({ original }) =>
    matchesPrintedPackageAmount(label, original),
  );
  if (
    compatible.length === 1 &&
    authority !== 'verified-maker-title' &&
    authority !== 'explicit-maker'
  )
    return compatible[0]?.original;
  const winner = mostSimilarCompatiblePrintedProduct(
    recognized,
    compatible.map(item => item.comparable),
    withoutPrintedPackageWeight(label),
    authority,
    permitsMissingFiber,
  );
  return compatible.find(item => item.comparable === winner)?.original;
}

/** Only a complete observed explicit maker can fence a known contradictory
 * producer. A title with missing producer is not itself a contradiction or
 * authority to rescue a conflicting set of references. */
export function printedMakerCandidateQualifier(
  label: string,
  confirmed: boolean,
  claimedMaker: { name?: string; complete: boolean },
) {
  const observed = claimedMaker.name && printedLabelKey(claimedMaker.name);
  const maker =
    claimedMaker.complete &&
    printedLabelKey(printedManufacturer(claimedMaker.name ?? null) ?? '');
  return function <T>(
    rows: readonly T[],
    food: (candidate: T) => NutritionReferenceFood,
  ) {
    const verified: T[] = [];
    let foreign = false;
    if (confirmed) {
      for (const candidate of rows) {
        const original = food(candidate);
        if (!maker) {
          if (
            namedPackageLabel(label, original) &&
            (!observed ||
              printedManufacturerTitleKeys(original.manufacturer).includes(
                observed,
              ))
          )
            verified.push(candidate);
          continue;
        }
        const registered = printedLabelKey(
          printedManufacturer(original.manufacturer) ?? '',
        );
        // A registered cooperative can print its retail stem. The same row
        // must already contain the complete visible title; the stem is not a
        // producer alias and cannot qualify a bare or different product name.
        const cooperativeLiteral =
          printedManufacturerTitleKeys(original.manufacturer).includes(maker) &&
          namedPackageLabel(label, original) &&
          printedLabelKey(withoutPrintedPackageWeight(original.name)) ===
            printedLabelKey(withoutPrintedPackageWeight(label));
        if (maker === registered || cooperativeLiteral)
          verified.push(candidate);
        else if (registered) foreign = true;
      }
    }
    if (verified.length && rows.length > 1)
      return {
        rows: verified,
        verified: maker
          ? ('explicit-maker' as const)
          : ('verified-maker-title' as const),
      };
    if (foreign) return;
    return { rows, verified: false as const };
  };
}

/** Only a fully inspected current photo can vouch for the exact printed
 * producer. Mere model text, split labels and multi-photo runs cannot. */
export function printedFiber(
  label: string,
  evidence: PrintedMealCatalogEvidence,
  confirmedClaim: boolean,
) {
  if (
    confirmedClaim &&
    evidence.admittedPhotoIds?.length === 1 &&
    evidence.groups.length === 1 &&
    evidence.groups[0]?.complete &&
    evidence.groups[0].photoId === evidence.admittedPhotoIds[0]
  )
    return (food: NutritionReferenceFood) => namedPackageLabel(label, food);
}

/** A literal maker can corroborate the observed package title. An unqualified
 * bare echo still belongs to ordinary catalog ranking. */
export function printedPackageAuthority(
  label: string,
  candidates: readonly NutritionReferenceFood[],
) {
  return candidates.some(food => namedPackageLabel(label, food))
    ? ('verified-package' as const)
    : undefined;
}
