import { foodSearchName } from '../nutritionReference/foodSearchName';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import {
  manualMealManufacturerKey,
  mealProductKey,
} from './mealMenuCatalogLabel';
import { distance } from './mealMenuCatalogSimilarity';
import { compatibleMealSnackAlias } from './mealSnackCatalogIdentity';
import { retainsPrintedProductMarks } from './mealMenuCatalogPrintedNutrition';
import type {
  NutritionReferenceFood,
  NutritionReferenceSearch,
} from '../nutritionReference/nutritionReferenceSearch';

/** A selected catalog reference does not establish an unseen manufacturer
 * or variant. Retain the detected name unless the catalog changes only its
 * spelling, the producer was claimed, or the reference has no producer. */
export function automaticCatalogDisplayName(
  recognized: string,
  referenceName: string,
  food: NutritionReferenceFood,
  brand: string | undefined,
  verifiedProduct: boolean,
) {
  if (brand || food.manufacturer === null) return referenceName;
  const detected = mealProductKey(recognized);
  const reference = mealProductKey(referenceName);
  if (addsUnobservedCatalogMaker(recognized, referenceName, food))
    return recognized;
  return verifiedProduct ||
    detected === reference ||
    ([...detected].length === [...reference].length &&
      distance(detected, reference) <= 2)
    ? referenceName
    : recognized;
}

/** A catalog source reference may have a producer that was not seen. The
 * immutable row still links; don't add its unseen producer to the menu name. */
export function addsUnobservedCatalogMaker(
  recognized: string,
  referenceName: string,
  food: NutritionReferenceFood,
) {
  const maker =
    food.manufacturer && manualMealManufacturerKey(food.manufacturer);
  return Boolean(
    maker &&
    mealProductKey(referenceName).includes(maker) &&
    !mealProductKey(recognized).includes(maker),
  );
}

export function mealMenuCatalogSearch(
  reference: Pick<NutritionReferenceSearch, 'search'>,
) {
  const search: NutritionReferenceSearch['search'] = (query, options) =>
    reference.search(query, options).catch(() => []);
  return async (query: string, manufacturer?: string) => {
    const ordinary = search(query, {
      limit: NUTRITION_REFERENCE_RESULT_LIMIT,
    });
    if (!manufacturer) return ordinary;
    // Keep the ordinary ordering first. A separate bounded page prevents
    // otherwise related rows from other producers exhausting discovery.
    const [regular, qualified] = await Promise.all([
      ordinary,
      search(query, { packagedManufacturer: manufacturer }),
    ]);
    return [...regular, ...qualified];
  };
}

/** Use the same bounded whole-query candidate discovery as Food Search.
 * One-letter contains would scan every category, and a dish-only page
 * concealed equally relevant raw and processed foods. New rows must still
 * pass the photo ranker's independent form, brand and variant checks. */
export async function mealMenuCatalogAlternatives(
  reference: Pick<ManualNutritionReferenceSearch, 'searchSimilar'>,
  search: ReturnType<typeof mealMenuCatalogSearch>,
  query: string,
  hints: readonly string[],
  keyword: readonly NutritionReferenceFood[],
  brand?: string,
): Promise<readonly NutritionReferenceFood[]> {
  const distinct = new Map<string, string>();
  for (const term of hints) {
    const key = foodSearchName(term);
    if (key.length >= 2) distinct.set(key, term);
  }
  const alternatives = await Promise.all([
    ...[...distinct.values()].map(term => search(term, brand)),
    reference
      .searchSimilar?.(query, {
        limit: NUTRITION_REFERENCE_RESULT_LIMIT,
        keyword,
      })
      .catch(() => []) ?? [],
  ]);
  return alternatives.flat();
}

const coldCoffee =
  /^(?:아이스커피|커피아이스|냉커피|icedcoffee|coffeeiced|icecoffee)$/u;

/** Only an empty public page can try an existing recognition alias. Liquid
 * coffee describes the same catalog family, not a guessed café or recipe. */
export function mealCatalogEmptyQuery(
  name: string,
  request = name,
  producer?: string,
) {
  // Substitute only an equivalent spelling. FTS ignores some punctuation, so
  // a generated alias must not silently remove a meaningful product sign.
  const alias =
    compatibleMealSnackAlias(name, request, producer) ??
    (!producer && coldCoffee.test(foodSearchName(name))
      ? '액상커피'
      : mealProductKey(request));
  return alias !== foodSearchName(request) &&
    retainsPrintedProductMarks(name, alias) &&
    retainsPrintedProductMarks(request, alias)
    ? alias
    : undefined;
}

export function isColdMealCoffee(name: string) {
  return coldCoffee.test(foodSearchName(name));
}

export type GenericLiquidCoffeeEvidence =
  readonly NutritionReferenceFood[] | 'incomplete';

export function isGenericLiquidCoffeeReference(food: NutritionReferenceFood) {
  return food.manufacturer === null && isLiquidCoffeeReference(food);
}

export function isLiquidCoffeeReference(food: NutritionReferenceFood) {
  return (
    food.kind === 'processed' &&
    foodSearchName(food.name) === '커피' &&
    food.representativeName !== null &&
    foodSearchName(food.representativeName) === '액상커피' &&
    food.category !== null &&
    foodSearchName(food.category) === '음료류'
  );
}

/** Read the next indexed row as a completeness witness only. A full
 * candidate window does not prove all generic compositions agree. */
export async function loadGenericLiquidCoffeeReferences(
  reference: Pick<NutritionReferenceSearch, 'search'>,
): Promise<GenericLiquidCoffeeEvidence> {
  const rows = await reference
    .search('커피', {
      kind: 'processed',
      exactUnbranded: true,
      limit: NUTRITION_REFERENCE_RESULT_LIMIT + 1,
    })
    .catch(() => undefined);
  if (!rows || rows.length > NUTRITION_REFERENCE_RESULT_LIMIT)
    return 'incomplete';
  return rows.filter(isGenericLiquidCoffeeReference);
}

/** Narrow on the printed manufacturer and processed kind before paging; any
 * full page is still unresolved, and never evidence of a unique product. */
export function printedMealProductSearch(
  reference: Pick<NutritionReferenceSearch, 'search'>,
) {
  return (query: string, manufacturer?: string) =>
    reference.search(query, {
      kind: 'processed',
      limit: NUTRITION_REFERENCE_RESULT_LIMIT,
      ...(manufacturer ? { packagedManufacturer: manufacturer } : {}),
    });
}
