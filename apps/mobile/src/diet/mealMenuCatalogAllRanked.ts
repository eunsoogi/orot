import { MealMenuItemSchema } from '@orot/domain';
import type { ManualNutritionReferenceSearch } from '../nutritionReference/manualNutritionReferenceSearch';
import { highestRankedMealFood } from './mealFoodSearch';
import type { MealFoodPersonalRanking } from './mealFoodPersonalRanking';
import {
  mealFoodSnapshot,
  type MealMenuCatalogMatch,
} from './mealFoodSnapshot';
import { manualMenuItem } from './mealEdits';
import type { PrintedMealCatalogEvidence } from './mealMenuCatalogPrintedEvidence';
import { printedMealCatalog } from './mealMenuCatalogPrintedLabel';
import {
  printedLabelKey,
  printedManufacturer,
  withoutPrintedPackageWeight,
} from './mealMenuCatalogPrintedIdentity';
import {
  addsUnobservedCatalogMaker,
  isColdMealCoffee,
  isLiquidCoffeeReference,
  mealCatalogEmptyQuery,
  printedMealProductSearch,
} from './mealMenuCatalogSearch';
import { conflictsObservedMealProductSigns } from './mealMenuObservedTitle';
import { canonicalMealCatalogDisplay } from './mealMenuCatalogPackageMeasure';
import { isExactPrintedMakerTitle } from './mealMenuCatalogPrintedReference';
import {
  differsInCatalogFoodForm,
  productLabelHintSeparator,
} from './mealMenuCatalogLabel';
import { menuNameKey } from './mealMenuRecognitionResponse';

/** Only a proven current photo can correct the query text. The matching All
 * page owns candidate ranking and tie order after the query is established. */
export async function resolveRankedMealMenu(
  openReference: () => Promise<
    Pick<ManualNutritionReferenceSearch, 'search' | 'searchSimilar'> &
      Partial<Pick<ManualNutritionReferenceSearch, 'dataVersion'>>
  >,
  names: readonly string[],
  current: () => boolean,
  hints?: Readonly<Record<string, string>>,
  evidence?: PrintedMealCatalogEvidence,
  personal?: MealFoodPersonalRanking,
) {
  const matched = new Map<string, MealMenuCatalogMatch>();
  const scope = { current, signal: evidence?.signal };
  const witnessed = new Set(
    evidence?.groups.flatMap(group =>
      group.complete
        ? group.lines.map(line =>
            printedLabelKey(withoutPrintedPackageWeight(line)),
          )
        : [],
    ),
  );
  // Preserve the existing exact recognition-name correction, including a
  // uniquely proved label in several owned photos. Ask for names only: no
  // selected SKU, negative decision, or unverified image text is passed to the search ranker.
  const corrected =
    evidence && witnessed.size
      ? await openReference()
          .then(reference =>
            printedMealCatalog(
              names,
              hints,
              { ...evidence, withhold: () => {} },
              current,
              printedMealProductSearch(reference),
              food => manualMenuItem(food.name),
              menuNameKey,
            ),
          )
          .catch(() => undefined)
      : undefined;
  for (const name of names) {
    if (!current()) break;
    const key = menuNameKey(name);
    const label = corrected?.get(key)?.name;
    const recognized = label && withoutPrintedPackageWeight(label).trim();
    const query =
      recognized && witnessed.has(printedLabelKey(recognized))
        ? recognized
        : name;
    const select = (text: string) =>
      highestRankedMealFood(
        openReference,
        text,
        personal?.candidates(key, text) ?? [],
        scope,
      );
    let selected = await select(query);
    const isCorrection = menuNameKey(query) !== key;
    const failedVerifiedQuery =
      isCorrection && selected.status === 'unavailable';
    // Only a completed empty corrected lookup can use the existing fallback.
    if (selected.status === 'no-match' && isCorrection)
      selected = await select(name);
    if (selected.status === 'cancelled' || !current()) break;
    if (selected.status === 'unavailable') {
      evidence?.withhold(key);
      // Complete current printed evidence already proved the name, but a
      // failed All search cannot attach a public/personal nutrition source.
      if (failedVerifiedQuery) {
        const observed = MealMenuItemSchema.safeParse(manualMenuItem(query));
        if (observed.success) matched.set(key, observed.data);
      }
      continue;
    }
    if (selected.status === 'no-match') {
      const [request, producer] = Object.hasOwn(hints ?? {}, name)
        ? (hints?.[name]?.split(productLabelHintSeparator) ?? [])
        : [];
      const alias = mealCatalogEmptyQuery(name, request, producer);
      if (
        alias &&
        ![name, query].some(
          previous => menuNameKey(previous) === menuNameKey(alias),
        )
      )
        selected = await select(alias);
    }
    if (selected.status === 'cancelled' || !current()) break;
    if (selected.status === 'unavailable') evidence?.withhold(key);
    if (selected.status !== 'match') continue;
    // Like explicit selection, keep the exact source reference even if every
    // nutrient is unreported. Schema-invalid source rows are never saved.
    const snapshot = MealMenuItemSchema.safeParse(
      mealFoodSnapshot(selected.result),
    );
    if (!snapshot.success) {
      evidence?.withhold(key);
      continue;
    }
    if (selected.result.kind === 'custom') {
      // A private reference supplies its own nutrition, not the observed title.
      matched.set(key, { ...snapshot.data, name });
      continue;
    }
    const food = selected.result.food;
    const canonicalName = canonicalMealCatalogDisplay(food, snapshot.data.name);
    const maker = printedManufacturer(food.manufacturer);
    // The public row can win without proving that its differently marked
    // label or food form is what the meal actually showed.
    const titleChanged =
      differsInCatalogFoodForm(name, food.name) ||
      conflictsObservedMealProductSigns(name, food.name, maker);
    // Keep an explicitly recognized maker only when the selected reference
    // explicitly accounts for it and its literal product signs agree.
    const witnessedCatalogTitle =
      query !== name &&
      printedLabelKey(withoutPrintedPackageWeight(food.name)) ===
        printedLabelKey(query);
    const display =
      isColdMealCoffee(name) && isLiquidCoffeeReference(food)
        ? name
        : ([query, name].find(
            text =>
              ((text === query && witnessedCatalogTitle) ||
                isExactPrintedMakerTitle(food, text)) &&
              !conflictsObservedMealProductSigns(text, food.name, maker),
          ) ??
          (titleChanged ||
          addsUnobservedCatalogMaker(name, snapshot.data.name, food)
            ? name
            : undefined));
    // A materially different source title is not a historical synonym.
    // Keep the reference without letting that title deduplicate this item.
    const otherObservedIdentity = titleChanged && display === name;
    matched.set(key, {
      ...snapshot.data,
      name: display ?? canonicalName,
      ...(display && display !== canonicalName && !otherObservedIdentity
        ? { catalogName: canonicalName }
        : {}),
    });
  }
  return matched;
}
