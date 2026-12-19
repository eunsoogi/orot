import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { mealProductKey } from './mealMenuCatalogLabel';
import {
  comparePrintedFoodClasses,
  printedFoodClass,
} from './mealMenuCatalogPrintedClass';
import {
  exactPrintedIdentities,
  matchesPrintedPackageAmount,
  printedLabelKey,
  printedManufacturer,
  printedPackageMeasure,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { namedPackageLabel } from './mealMenuCatalogPrintedPackageLookup';

type PrintedLookup = NonNullable<
  Awaited<ReturnType<typeof exactPrintedIdentities>>
>;

/** One complete maker-bearing line can identify a physical sibling. Do not
 * let the matching title alone hide genuinely conflicting packages or facts. */
function sameMeasuredSibling(
  shown: string,
  raw: readonly string[] | undefined,
  proposed: PrintedLookup,
  observed: PrintedLookup,
) {
  if (!raw || !proposed.complete || !observed.complete) return false;
  const labels = raw.filter(line => {
    const measured = printedPackageMeasure(line);
    return measured && printedLabelKey(measured.title) === shown;
  });
  const label = labels[0];
  if (labels.length !== 1 || !label) return false;
  const compatible = ([, food]: [string, NutritionReferenceFood]) =>
    matchesPrintedPackageAmount(label, food);
  const claims = [...proposed.matches].filter(compatible);
  const matches = [...observed.matches].filter(compatible);
  const match = matches[0];
  return (
    proposed.matches.size > 1 &&
    claims.length === 1 &&
    matches.length === 1 &&
    match !== undefined &&
    match[0] === claims[0]?.[0] &&
    namedPackageLabel(label, match[1])
  );
}

/** Compare the actual literal catalog records, not a fixed flavor list nor
 * the OEM's name as the presumed retail brand. The form named by both
 * exact catalog titles only decides whether a different SKU is relevant. */
export async function hasVerifiedPrintedRival(
  title: string,
  taggedMaker: string | undefined,
  lines: readonly string[],
  search: SearchPrintedProduct,
  current: () => boolean,
  unrelatedLabels: Set<string>,
  completeSinglePhotoLines?: readonly string[],
) {
  const brandedTitle =
    taggedMaker &&
    !mealProductKey(title).startsWith(mealProductKey(taggedMaker))
      ? taggedMaker + ' ' + title
      : title;
  const wantedKey = printedLabelKey(brandedTitle);
  const admitted = new Map<string, string>();
  let exactLabelSeen = false;
  for (const line of lines) {
    const shown = printedLabelKey(line);
    if (!shown) continue;
    if (shown === wantedKey) exactLabelSeen = true;
    else admitted.set(shown, line);
  }
  if (!admitted.size) return false;
  const proposed = await exactPrintedIdentities(
    brandedTitle,
    search,
    current,
    2,
    taggedMaker,
  );
  if (!current()) return false;
  if (!proposed) return true;

  // Both title structures come from verified catalog rows. A normalized OCR
  // occurrence can only limit the bounded lookup, not identify a food class.
  const claims: {
    identity: string;
    evidence: ReturnType<typeof printedFoodClass>;
  }[] = [];
  const forms = new Set<string>();
  const searchAnchors = new Set<string>();
  const verifiedManufacturers = new Map<string, string>();
  for (const [identity, food] of proposed.matches) {
    const maker = printedManufacturer(food.manufacturer);
    const evidence = printedFoodClass(food);
    const keys = [...evidence.probes].filter(
      key => taggedMaker || (maker && wantedKey !== key),
    );
    if (!keys.length) continue;
    claims.push({ identity, evidence });
    for (const key of keys) forms.add(key);
    for (const word of evidence.words)
      if (word.length >= 2) searchAnchors.add(word);
    if (maker) verifiedManufacturers.set(printedLabelKey(maker), maker);
  }
  if (!claims.length) return false;
  const verifiedMaker =
    verifiedManufacturers.size === 1
      ? verifiedManufacturers.values().next().value
      : undefined;
  const lookupForms = [...forms];
  const corroborated =
    exactLabelSeen && proposed.complete && proposed.matches.size === 1;
  for (const [shown, line] of admitted) {
    // The normalized occurrence only bounds the lookup. The observed item's
    // actual form also comes from its exact official title, never the raw OCR.
    const directForm = lookupForms.some(form => shown.includes(form));
    if (!directForm && ![...searchAnchors].some(word => shown.includes(word)))
      continue;
    const observed = await exactPrintedIdentities(
      line,
      search,
      current,
      2,
      verifiedMaker,
      lookupForms,
    );
    if (!current()) return false;
    if (!observed) {
      if (directForm) return true;
      continue;
    }
    if (
      sameMeasuredSibling(shown, completeSinglePhotoLines, proposed, observed)
    )
      continue;
    let unrelated =
      proposed.complete && observed.complete && observed.matches.size > 0;
    for (const [identity, food] of observed.matches) {
      const related = new Set<string>();
      const evidence = printedFoodClass(food);
      if (!directForm && !evidence.words.length) {
        unrelated = false;
        continue;
      }
      for (const claim of claims) {
        const relationship = comparePrintedFoodClasses(
          claim.evidence,
          evidence,
        );
        if (relationship !== 'unrelated') unrelated = false;
        if (relationship === 'same') related.add(claim.identity);
        if (
          relationship === 'uncertain' &&
          claim.identity !== identity &&
          !corroborated
        )
          return true;
      }
      if (
        related.size > 0 &&
        (!proposed.complete ||
          !observed.complete ||
          related.size !== 1 ||
          !related.has(identity))
      )
        return true;
    }
    if (unrelated) unrelatedLabels.add(shown);
  }
  return false;
}
