import { MealMenuItemSchema, type MealMenuItem } from '@orot/domain';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import {
  ambiguousProductBrand,
  matchesMealProductLabel,
  matchesExplicitNutritionVariant,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import { catalogQueries, catalogSimilarity } from './mealMenuCatalogSimilarity';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type {
  NutritionReferenceFood,
  NutritionReferenceSearch,
} from '../nutritionReference/nutritionReferenceSearch';
import {
  hasLinkableMealFoodNutrition,
  mealFoodSnapshot,
} from './mealFoodSnapshot';
import {
  isGenericPackagedSnack,
  mealSnackAlternateQuery,
  mealSnackCatalogQuery,
  mealSnackCatalogScore,
  packagedCatalogManufacturer,
} from './mealSnackCatalogIdentity';
import {
  sameExampleReference,
  type MenuExampleReference,
} from './mealMenuExamples';
import { menuNameKey } from './mealMenuRecognitionResponse';
import {
  printedMealCatalog,
  type PrintedMealCatalogEvidence,
} from './mealMenuCatalogPrintedLabel';
import {
  mealMenuCatalogSearch,
  printedMealProductSearch,
} from './mealMenuCatalogSearch';
export type ResolveMealMenuCatalog = (
  names: readonly string[],
  current: () => boolean,
  hints?: Readonly<Record<string, string>>,
  prefer?: MenuExampleReference,
  mode?: 'canonical-only' | 'printed-label',
  printedEvidence?: PrintedMealCatalogEvidence,
) => Promise<ReadonlyMap<string, MealMenuItem>>;

function catalogServing(
  food: NutritionReferenceFood,
): MealMenuItem | undefined {
  const parsed = MealMenuItemSchema.safeParse(
    mealFoodSnapshot({ kind: 'public', food }),
  );
  return parsed.success && hasLinkableMealFoodNutrition(parsed.data)
    ? parsed.data
    : undefined;
}
function genericLiquidCoffee(foods: readonly NutritionReferenceFood[]) {
  // The bundled generic liquid drink is a fallback reference for composition,
  // not an identification of cold preparation, recipe, brand or amount eaten.
  for (const food of foods) {
    if (
      food.kind !== 'processed' ||
      food.manufacturer !== null ||
      foodSearchName(food.name) !== '커피' ||
      food.representativeName === null ||
      foodSearchName(food.representativeName) !== '액상커피' ||
      food.category === null ||
      foodSearchName(food.category) !== '음료류'
    )
      continue;
    const item = catalogServing(food);
    if (item?.servingUnit === 'ml') return item;
  }
}

const coldCoffee =
  /^(?:아이스커피|커피아이스|냉커피|icedcoffee|coffeeiced|icecoffee)$/u;

function rank(
  name: string,
  foods: readonly NutritionReferenceFood[],
  generic?: MealMenuItem,
  prefer?: MenuExampleReference,
  brand?: string,
  baseName = name,
) {
  let best: { score: number; item: MealMenuItem } | undefined = generic
    ? { score: 89, item: { ...generic, name: baseName } }
    : undefined;
  let learned: typeof best;
  const rolls = foodSearchName(name).endsWith('김밥');
  const seen = new Set<string>();
  const exactKey = foodSearchName(baseName);
  const exactProducers = new Set(
    foods
      .filter(
        food =>
          food.kind === 'processed' && foodSearchName(food.name) === exactKey,
      )
      .map(packagedCatalogManufacturer)
      .filter(Boolean),
  );
  const needsProductProof =
    !brand && (isGenericPackagedSnack(baseName) || exactProducers.size > 1);
  for (const food of foods) {
    if (seen.has(food.code)) continue;
    seen.add(food.code);
    const snack = mealSnackCatalogScore(baseName, name, brand, food);
    let match = snack ?? 0;
    if (snack === undefined) {
      if (
        needsProductProof &&
        (food.manufacturer !== null || foodSearchName(food.name) !== exactKey)
      )
        continue;
      if (brand && !matchesMealProductLabel(name, brand, food)) continue;
      if (!matchesExplicitNutritionVariant(baseName, food)) continue;
      const candidate = brand ? { ...food, manufacturer: null } : food;
      const anchor = catalogSimilarity(baseName, candidate);
      if (anchor) match = Math.max(anchor, catalogSimilarity(name, candidate));
    }
    if (!match) continue;
    const item = catalogServing(food);
    if (!item) continue;
    const score = match + (rolls && item.servingUnit === 'g' ? 2 : 0);
    // Do not replace a tie: keep the ordering from the existing catalog.
    if (!best || score > best.score) best = { score, item };
    if (prefer && sameExampleReference(item.foodRef, prefer))
      learned = { score, item };
  }
  // The historical identity must pass this same text ranker and cannot
  // displace a high-confidence result for another food.
  return learned && (!best || best.score < 110) ? learned : best;
}

/** Match locally after the photo responder, storing the catalog's reference
 * serving rather than inferring the name, brand, recipe or quantity eaten. */
export function createMealMenuCatalogResolver(
  openReference: () => Promise<Pick<NutritionReferenceSearch, 'search'>>,
): ResolveMealMenuCatalog {
  return async (names, current, hintByName, prefer, mode, printedEvidence) => {
    const matches = new Map<string, MealMenuItem>();
    if (!names.length || !current()) return matches;
    const reference = await openReference().catch(() => undefined);
    if (!reference && mode === 'printed-label' && printedEvidence)
      for (const name of names) printedEvidence.withhold(menuNameKey(name));
    if (!reference) return matches;
    const search = mealMenuCatalogSearch(reference);
    if (mode === 'printed-label')
      return printedEvidence
        ? printedMealCatalog(
            names,
            hintByName,
            printedEvidence,
            current,
            printedMealProductSearch(reference),
            catalogServing,
            menuNameKey,
          )
        : matches;
    for (const name of names) {
      if (!current()) break;
      const key = menuNameKey(name);
      if (matches.has(key)) continue;
      if (mode === 'canonical-only') {
        // Existing examples are already named. One search is enough to
        // verify a retrievable exact result; never fan out to fuzzy variants.
        const rows = await search(name);
        if (!current()) break;
        const exact = rows
          .map(catalogServing)
          .find(item => item?.name === name);
        if (exact) matches.set(key, exact);
        continue;
      }
      const hint =
        hintByName && Object.hasOwn(hintByName, name)
          ? (hintByName[name] ?? name)
          : name;
      const [request = name, brand] = hint.split(productLabelHintSeparator);
      if (brand === ambiguousProductBrand) continue;
      const snackQuery = mealSnackCatalogQuery(name, request);
      const [query, ...hints] = catalogQueries(snackQuery ?? request);
      const alternativesToSearch = snackQuery
        ? [
            mealSnackAlternateQuery(snackQuery) ?? snackQuery.split(' ')[0]!,
            ...hints.slice(0, 3),
          ]
        : request === name
          ? hints
          : [name, ...hints.slice(0, 3)];
      if (brand) alternativesToSearch.splice(3, 1, brand);
      const primary = await search(query ?? request, false, brand);
      if (!current()) break;
      const unbranded =
        !brand && isGenericPackagedSnack(name)
          ? await reference
              .search(name, {
                exactUnbranded: true,
                limit: NUTRITION_REFERENCE_RESULT_LIMIT,
              })
              .catch(() => [])
          : [];
      if (!current()) break;
      let winner = rank(
        request,
        [...primary, ...unbranded],
        undefined,
        prefer,
        brand,
        name,
      );
      // Typed search's high-confidence source already wins. Otherwise query
      // at most four narrower terms and re-rank the same bounded references.
      if (!winner || winner.score < 110) {
        const distinct = new Map(
          alternativesToSearch.map(term => [foodSearchName(term), term]),
        );
        const alternatives = await Promise.all(
          [...distinct.values()].map(term => search(term, true, brand)),
        );
        if (!current()) break;
        const generic =
          !brand && coldCoffee.test(foodSearchName(name))
            ? genericLiquidCoffee(
                await reference
                  .search('커피', {
                    kind: 'processed',
                    exactUnbranded: true,
                    limit: NUTRITION_REFERENCE_RESULT_LIMIT,
                  })
                  .catch(() => []),
              )
            : undefined;
        if (!current()) break;
        winner = rank(
          request,
          [...primary, ...unbranded, ...alternatives.flat()],
          generic,
          prefer,
          brand,
          name,
        );
      }
      if (winner) matches.set(key, winner.item);
    }
    return matches;
  };
}
