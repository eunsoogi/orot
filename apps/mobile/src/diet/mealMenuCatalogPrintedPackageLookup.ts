import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  exactPrintedIdentities,
  matchesPrintedPackageAmount,
  mostSimilarCompatiblePrintedProduct,
  printedLabelKey,
  printedLabelWords,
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
) {
  // Recheck the amount on the original row, before the score-only title
  // projection removes literal package fields. Do not synthesize metadata.
  const compatible = candidates.filter(({ original }) =>
    matchesPrintedPackageAmount(label, original),
  );
  if (compatible.length === 1 && authority !== 'verified-maker-title')
    return compatible[0]?.original;
  const winner = mostSimilarCompatiblePrintedProduct(
    recognized,
    compatible.map(item => item.comparable),
    withoutPrintedPackageWeight(label),
    authority,
  );
  return compatible.find(item => item.comparable === winner)?.original;
}
