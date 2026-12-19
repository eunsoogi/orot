import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import {
  mealProductFamilyKey,
  mealProductKey,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import type { MealPhotoPackageLabelGroup } from './mealPhotoPackageEvidence';
import {
  printedLabelKey,
  printedManufacturer,
  withoutPrintedPackageWeight,
  type SearchPrintedProduct,
} from './mealMenuCatalogPrintedIdentity';
import { hasVerifiedPrintedRival } from './mealMenuCatalogPrintedRival';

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
  const raw = groups.flatMap(group => group.lines);
  const lines = raw.map(withoutPrintedPackageWeight);
  const complete = groups.every(group => group.complete);
  if (
    await hasVerifiedPrintedRival(
      taggedMaker && requested ? requested : recognized,
      taggedMaker,
      lines,
      search,
      current,
      unrelatedLabels,
      !hint && complete && groups.length === 1 ? raw : undefined,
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
