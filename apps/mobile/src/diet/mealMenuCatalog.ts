import { MealMenuItemSchema, type MealMenuItem } from '@orot/domain';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import {
  ambiguousProductBrand,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import { catalogQueries } from './mealMenuCatalogSimilarity';
import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../nutritionReference/nutritionReferenceQuery';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  hasLinkableMealFoodNutrition,
  mealFoodSnapshot,
} from './mealFoodSnapshot';
import {
  isGenericPackagedSnack,
  mealSnackAlternateQuery,
  mealSnackCatalogQuery,
} from './mealSnackCatalogIdentity';
import type { MenuExampleReference } from './mealMenuExamples';
import { menuNameKey } from './mealMenuRecognitionResponse';
import { printedMealCatalog } from './mealMenuCatalogPrintedLabel';
import type { PrintedMealCatalogEvidence } from './mealMenuCatalogPrintedEvidence';
import {
  loadGenericLiquidCoffeeReferences,
  mealMenuCatalogAlternatives,
  mealMenuCatalogSearch,
  printedMealProductSearch,
} from './mealMenuCatalogSearch';
import { rankMealCatalog } from './mealMenuCatalogRanking';

type MealCatalogReference = Pick<
  ManualNutritionReferenceSearch,
  'search' | 'searchSimilar'
>;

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
const coldCoffee =
  /^(?:아이스커피|커피아이스|냉커피|icedcoffee|coffeeiced|icecoffee)$/u;

/** Match locally after the photo responder, storing the catalog's reference
 * serving rather than inferring the name, brand, recipe or quantity eaten. */
export function createMealMenuCatalogResolver(
  openReference: () => Promise<MealCatalogReference>,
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
      const primary = await search(query ?? request, brand);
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
      const deferred = printedEvidence?.deferredPackageChecks?.get(key);
      // A high first-page score does not prove that it is the highest or
      // unique. Search the existing bounded alternatives before attaching.
      const candidates = [...primary, ...unbranded];
      const alternatives = await mealMenuCatalogAlternatives(
        reference,
        search,
        request,
        alternativesToSearch,
        candidates,
        brand,
      );
      if (!current()) break;
      const generic =
        !brand &&
        deferred !== 'bare-identity' &&
        coldCoffee.test(foodSearchName(name))
          ? await loadGenericLiquidCoffeeReferences(reference)
          : undefined;
      if (!current()) break;
      const winner = rankMealCatalog(
        request,
        [...candidates, ...alternatives],
        catalogServing,
        generic,
        prefer,
        brand,
        name,
        deferred,
      );
      if (winner === 'ambiguous') printedEvidence?.withhold(key);
      else if (winner === 'ordinary-dish-tie') {
        if (printedEvidence?.withholdDishTie)
          printedEvidence.withholdDishTie(key);
        else printedEvidence?.withhold(key);
      } else if (winner) matches.set(key, winner.item);
    }
    return matches;
  };
}
