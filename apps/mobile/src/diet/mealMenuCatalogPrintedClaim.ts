import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import {
  mealProductFamilyKey,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';

import {
  comparePrintedFoodClasses,
  printedFoodClass,
} from './mealMenuCatalogPrintedClass';
import {
  exactPrintedIdentities,
  printedLabelKey,
  printedManufacturer,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';

const tail = (name: string) => mealProductFamilyKey(name).slice(-2);
const ambiguousMaker = Symbol('ambiguous printed claim maker');

function packagedClaim(name: string, maker: string) {
  const key = mealProductKey(name);
  const literal = mealProductKey(maker);
  const brand = mealProductKey(printedManufacturer(maker) ?? '');
  const prefix = key.startsWith(literal) ? literal : brand;
  const body = key.startsWith(prefix) ? key.slice(prefix.length) : key;
  const family = mealProductFamilyKey(body);
  if (brand.length < 2 || family.length < 2) return;
  return { labels: [literal + body, brand + body], family };
}

/** A bare model name cannot tell us which word is the manufacturer. A
 * matching official product may identify it, but not prove it was pictured. */
async function officialMaker(
  name: string,
  search: SearchPrintedProduct,
  current: () => boolean,
): Promise<string | typeof ambiguousMaker | undefined> {
  const key = mealProductKey(name);
  const found = await search(name).catch(() => undefined);
  if (!current()) return;
  // A temporarily failed catalog lookup cannot license ordinary ranking
  // when current local evidence could contradict the claimed identity.
  if (!found) return ambiguousMaker;
  const makers = new Set<string>();
  for (const row of found) {
    if (row.kind !== 'processed' || mealProductKey(row.name) !== key) continue;
    const manufacturer = printedManufacturer(row.manufacturer);
    const maker = manufacturer && mealProductKey(manufacturer);
    if (maker && key.startsWith(maker) && packagedClaim(name, maker))
      makers.add(maker);
  }
  // If there is no exact manufacturer-bearing claim in the result, the
  // printed-label lookup can still use a more selective full printed title.
  if (
    makers.size > 1 ||
    (makers.size && found.length >= NUTRITION_REFERENCE_RESULT_LIMIT)
  )
    return ambiguousMaker;
  return makers.values().next().value;
}

/** Compare the actual literal catalog records, not a fixed flavor list nor
 * the OEM's name as the presumed retail brand. The form named by both
 * exact catalog titles only decides whether a different SKU is relevant. */
async function hasVerifiedPrintedRival(
  title: string,
  taggedMaker: string | undefined,
  lines: readonly string[],
  search: SearchPrintedProduct,
  current: () => boolean,
  unrelatedLabels: Set<string>,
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

/** Supply an exclusion decision, never use a related family or model tag
 * alone to put an official product in the meal. */
export async function reviewPrintedProductClaim(
  recognized: string,
  hint: string | undefined,
  groups: readonly MealPhotoPackageLabelGroup[],
  search: SearchPrintedProduct,
  current: () => boolean,
  unrelatedLabels: Set<string>,
): Promise<'matching' | 'ambiguous' | undefined> {
  if (!current()) return;
  const parts = hint?.split(productLabelHintSeparator);
  const requested = parts?.at(0);
  const taggedMaker = parts?.at(1);
  const lines = groups.flatMap(group =>
    group.lines.map(withoutPrintedPackageWeight),
  );
  const complete = groups.every(group => group.complete);
  if (
    await hasVerifiedPrintedRival(
      taggedMaker && requested ? requested : recognized,
      taggedMaker,
      lines,
      search,
      current,
      unrelatedLabels,
    )
  )
    return 'ambiguous';
  if (!current()) return;
  const recognizedKey = mealProductKey(recognized);
  const recognizedTail = tail(recognized);
  const nearByKind = lines.some(
    line =>
      mealProductKey(line) !== recognizedKey && tail(line) === recognizedTail,
  );
  const maker =
    taggedMaker ??
    (recognizedTail.length >= 2 && (!complete || nearByKind)
      ? await officialMaker(recognized, search, current)
      : undefined);
  if (!current() || !maker) return;
  if (maker === ambiguousMaker) return 'ambiguous';
  const claim = packagedClaim(
    taggedMaker && requested ? requested : recognized,
    maker,
  );
  if (!claim) return;
  if (!complete) return 'ambiguous';
  let matching = false;
  for (const line of lines) {
    if (unrelatedLabels.has(printedLabelKey(line))) continue;
    const key = mealProductKey(line);
    const family = mealProductFamilyKey(line);
    if (family.length <= claim.family.length || !family.endsWith(claim.family))
      continue;
    if (!claim.labels.includes(key)) return 'ambiguous';
    matching = true;
  }
  return matching ? 'matching' : undefined;
}
