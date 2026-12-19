import {
  manualMealManufacturerKey,
  manualMealProductIdentity,
  mealProductKey,
} from '../diet/mealMenuCatalogLabel';
import {
  catalogSimilarity,
  distance as catalogSpellingDistance,
  foodForm,
} from '../diet/mealMenuCatalogSimilarity';
import { manualSearchTerms } from './manualNutritionReferenceKeys';
import type { NutritionReferenceFood } from './nutritionReferenceSearch';

type ManufacturerWitness = { manufacturer: string; product: string };

const manufacturerKey = (food: Pick<NutritionReferenceFood, 'manufacturer'>) =>
  manualMealManufacturerKey(food.manufacturer ?? '');

function nearProduct(
  product: string,
  maker: string,
  food: NutritionReferenceFood,
) {
  const requested = manualMealProductIdentity(product);
  const label = manualMealProductIdentity(food.name);
  const unbranded = label.startsWith(maker) ? label.slice(maker.length) : label;
  return (
    requested === unbranded ||
    catalogSimilarity(requested, { ...food, manufacturer: null }) >= 100
  );
}

function termsWithoutMaker(terms: readonly string[], maker: string) {
  if (!maker) return undefined;
  for (let count = 1; count < terms.length; count++) {
    if (terms.slice(0, count).join('') === maker) return terms.slice(count);
    if (terms.slice(-count).join('') === maker) return terms.slice(0, -count);
  }
  return undefined;
}

/** A compact name does not authorize cutting off an arbitrary prefix. Match the
 * verified maker's exact length, and require the remaining label independently. */
function makerSpans(terms: readonly string[], maker: string) {
  const key = terms.join('');
  if (maker.length < 2 || key.length < maker.length + 2) return [];
  const front = key.slice(0, maker.length);
  const back = key.slice(-maker.length);
  return [
    { manufacturer: front, product: key.slice(maker.length) },
    { manufacturer: back, product: key.slice(0, -maker.length) },
  ];
}

export function resolveManualReferenceManufacturer(
  terms: readonly string[],
  foods: readonly NutritionReferenceFood[],
  alias: ManufacturerWitness | undefined,
  requireUnique = false,
): ManufacturerWitness | undefined {
  const byManufacturer = new Map<string, NutritionReferenceFood[]>();
  for (const food of foods) {
    const maker = manufacturerKey(food);
    if (maker.length < 2) continue;
    const found = byManufacturer.get(maker) ?? [];
    found.push(food);
    byManufacturer.set(maker, found);
  }
  let unique: ManufacturerWitness | undefined;
  for (const [manufacturer, records] of [...byManufacturer].sort(
    ([a], [b]) => b.length - a.length,
  )) {
    if (alias && manufacturer.length <= alias.manufacturer.length) continue;
    const explicitProduct = termsWithoutMaker(terms, manufacturer)?.join('');
    const witness =
      explicitProduct && explicitProduct.length >= 2
        ? { manufacturer, product: explicitProduct }
        : makerSpans(terms, manufacturer).find(
            span =>
              span.manufacturer === manufacturer &&
              records.some(food =>
                nearProduct(span.product, manufacturer, food),
              ),
          );
    if (!witness) continue;
    if (!requireUnique) return witness;
    if (unique) return undefined;
    unique = witness;
  }
  return unique ?? alias;
}

/** Retrieve the real literal product key once a catalog manufacturer
 * independently accounts for the name prefix/suffix. Keep the original
 * product tokens for the index; do not use a canonical display alias. */
export function indexedProductWithoutVerifiedMaker(
  input: string,
  verified: ManufacturerWitness,
): string | undefined {
  const words = manualSearchTerms(input);
  const choices = new Set<string>();
  const manufacturerIs = (terms: readonly string[]) =>
    terms.map(mealProductKey).join('') === verified.manufacturer;
  const keep = (parts: readonly string[]) => {
    const literal = parts.join('');
    if (mealProductKey(literal) === verified.product) choices.add(literal);
  };
  for (let n = 1; n < words.length; n++) {
    if (manufacturerIs(words.slice(0, n))) keep(words.slice(n));
    if (manufacturerIs(words.slice(-n))) keep(words.slice(0, -n));
  }
  return choices.size === 1 ? choices.values().next().value : undefined;
}

/** A near-miss maker is not permission to substitute that actual company.
 * Require the rest of the query to identify the same catalog product first. */
export function hasUnverifiedSimilarMaker(
  terms: readonly string[],
  candidates: readonly NutritionReferenceFood[],
) {
  return candidates.some(food => {
    const maker = manufacturerKey(food);
    return makerSpans(terms, maker).some(
      span =>
        span.manufacturer !== maker &&
        catalogSpellingDistance(span.manufacturer, maker) === 1 &&
        nearProduct(span.product, maker, food),
    );
  });
}

function retailTerms(food: NutritionReferenceFood, manufacturer: string) {
  const terms = manualSearchTerms(food.name)
    .filter(term => !/^\d+(?:ml|l|g|kg)$/iu.test(term))
    .map(mealProductKey)
    .filter(Boolean);
  const remainder = termsWithoutMaker(terms, manufacturer);
  if (remainder || !manufacturer) return remainder ?? terms;
  const [first, ...tail] = terms;
  if (first?.startsWith(manufacturer) && first.length > manufacturer.length)
    return [first.slice(manufacturer.length), ...tail];
  return terms;
}

/** A verified OEM does not verify a separate retail label. Guard the label
 * after removing the actual maker. An exact representative-name field on an
 * unbranded record can instead witness that word as the catalog ingredient. */
export function preservesUnverifiedRetailLabel(
  input: string,
  food: NutritionReferenceFood,
  requestedMaker: ManufacturerWitness | undefined,
) {
  if (food.kind !== 'processed') return true;
  const actualMaker = manufacturerKey(food);
  const terms = retailTerms(food, actualMaker);
  if (terms.length < 3) return true;
  const labelWord = terms[0]!;
  const product = manualMealProductIdentity(terms.slice(1).join(''));
  const key = manualMealProductIdentity(requestedMaker?.product ?? input);
  if (labelWord.length < 3 || !product || !key.endsWith(product)) return true;
  const requested = key.slice(0, -product.length);
  if (
    requested.length !== labelWord.length ||
    catalogSpellingDistance(requested, labelWord) !== 1
  )
    return true;
  return (
    !actualMaker && mealProductKey(food.representativeName ?? '') === labelWord
  );
}

/** A typo in an authoritative family may stand for the set of its actual
 * dishes, not a fabricated generic food. The displayed first name term must
 * independently identify that same preparation. */
export function matchesManualRepresentativeFamily(
  input: string,
  food: Pick<
    NutritionReferenceFood,
    'kind' | 'name' | 'manufacturer' | 'representativeName'
  >,
) {
  if (food.kind !== 'dish' || manufacturerKey(food) || !food.representativeName)
    return false;
  const family = mealProductKey(food.representativeName);
  const wanted = manualMealProductIdentity(input);
  if (
    !/^[가-힣]{2,}$/u.test(family) ||
    !/^[가-힣]+$/u.test(wanted) ||
    wanted.length !== family.length ||
    catalogSpellingDistance(wanted, family) !== 1 ||
    !foodForm(family)
  )
    return false;
  const [leading, ...qualifiers] = manualSearchTerms(food.name).map(
    mealProductKey,
  );
  return (
    leading === family &&
    !qualifiers.some(
      term => foodForm(term) || /(?:양념|가루|농축액|베이스)$/u.test(term),
    )
  );
}
