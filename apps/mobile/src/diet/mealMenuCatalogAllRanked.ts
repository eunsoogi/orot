import { MealMenuItemSchema, type MealMenuItem } from '@orot/domain';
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
  printedMealProductSearch,
} from './mealMenuCatalogSearch';
import { conflictsObservedMealProductSigns } from './mealMenuObservedTitle';
import { canonicalMealCatalogDisplay } from './mealMenuCatalogPackageMeasure';
import { isExactPrintedMakerTitle } from './mealMenuCatalogPrintedReference';
import {
  differsInCatalogFoodForm,
  variantKey,
  mealProductKey,
} from './mealMenuCatalogLabel';
import { menuNameKey } from './mealMenuRecognitionResponse';
import {
  mealPackageSearchInput,
  ownedMealPackageQuery,
} from './mealPackageSearchIdentity';

import {
  disagreesWithObservedMealFlavor,
  literalMealFlavorQuery,
  markedMealFlavorKey,
} from './mealProductQualifier';
import { ownedPrintedSpellingTitle } from './mealOwnedPrintedTitle';
import { sharePrintedCatalogReads } from './mealMenuCatalogPrintedIdentity';

// Neither a persisted field nor an alternate tie-break. An owned example may
// change the observed query, but cannot change the rank of that same query.
const genericDishTies = new WeakSet<MealMenuItem>();
export const hasRankedGenericDishTie = (item: MealMenuItem | undefined) =>
  item !== undefined && genericDishTies.has(item);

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
          .then(async reference => {
            const search = sharePrintedCatalogReads(
              printedMealProductSearch(reference),
            );
            const matches = await printedMealCatalog(
              names,
              hints,
              { ...evidence, withhold: () => {} },
              current,
              search,
              food => manualMenuItem(food.name),
              menuNameKey,
            );
            return { matches, search };
          })
          .catch(() => undefined)
      : undefined;
  for (const name of names) {
    if (!current()) break;
    const key = menuNameKey(name);
    const literal = literalMealFlavorQuery(name, hints?.[name]);
    const label = corrected?.matches.get(key)?.name;
    const recognized = label && withoutPrintedPackageWeight(label).trim();
    const retained =
      recognized && witnessed.has(printedLabelKey(recognized))
        ? recognized
        : undefined;
    const spelling =
      !retained && corrected
        ? await ownedPrintedSpellingTitle(
            literal,
            names.filter(value => value !== name),
            evidence,
            corrected.search,
            current,
          )
        : undefined;
    if (!current() || scope.signal?.aborted) break;
    const query = retained ?? spelling?.query ?? literal;
    const select = (text: string) =>
      highestRankedMealFood(
        openReference,
        ownedMealPackageQuery(text, evidence, current) ??
          mealPackageSearchInput(text).title,
        aliasQuery => personal?.candidates(key, aliasQuery) ?? [],
        scope,
      );
    let selected = await select(query);
    const isCorrection =
      Boolean(retained || spelling) && menuNameKey(query) !== key;
    const failedVerifiedQuery =
      isCorrection && selected.status === 'unavailable';
    // Only a completed empty corrected lookup can use the existing fallback.
    if (selected.status === 'no-match' && retained && isCorrection)
      selected = await select(literal);
    if (selected.status === 'cancelled' || !current()) break;
    if (selected.status === 'unavailable') {
      evidence?.withhold(key);
      // Complete current printed evidence already proved the name, but a
      // failed All search cannot attach a public/personal nutrition source.
      if (failedVerifiedQuery) {
        const observed = MealMenuItemSchema.safeParse(
          manualMenuItem(spelling?.display ?? query),
        );
        if (observed.success) matched.set(key, observed.data);
      }
      continue;
    }
    if (selected.status !== 'match') {
      // An empty local lookup cannot erase a complete observed marked flavor.
      const modifier = literal.slice(name.length).trim();
      if (markedMealFlavorKey(modifier)) {
        const observed = MealMenuItemSchema.safeParse(manualMenuItem(literal));
        if (observed.success) matched.set(key, observed.data);
      }
      continue;
    }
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
      matched.set(key, {
        ...snapshot.data,
        name: spelling?.display ?? literal,
      });
      continue;
    }
    const food = selected.result.food;
    const canonicalName = canonicalMealCatalogDisplay(food, snapshot.data.name);
    const maker = printedManufacturer(food.manufacturer);
    // The public row can win without proving that its differently marked
    // label or food form is what the meal actually showed.
    const titleChanged =
      selected.usedAlias ||
      differsInCatalogFoodForm(literal, food.name) ||
      disagreesWithObservedMealFlavor(literal, food.name) ||
      variantKey(mealProductKey(name)) !==
        variantKey(mealProductKey(food.name)) ||
      conflictsObservedMealProductSigns(name, food.name, maker);
    // Keep an explicitly recognized maker only when the selected reference
    // explicitly accounts for it and its literal product signs agree.
    const witnessedCatalogTitle =
      query !== name &&
      printedLabelKey(withoutPrintedPackageWeight(food.name)) ===
        printedLabelKey(query);
    const display =
      spelling?.display ??
      (isColdMealCoffee(name) && isLiquidCoffeeReference(food)
        ? name
        : ([query, name].find(
            text =>
              ((text === query && witnessedCatalogTitle) ||
                isExactPrintedMakerTitle(food, text)) &&
              !conflictsObservedMealProductSigns(text, food.name, maker),
          ) ??
          (titleChanged ||
          addsUnobservedCatalogMaker(name, snapshot.data.name, food)
            ? literal
            : undefined)));
    // A materially different source title is not a historical synonym.
    // Keep the reference without letting that title deduplicate this item.
    const otherObservedIdentity =
      titleChanged && display === literal && !spelling;
    const match = {
      ...snapshot.data,
      name: display ?? canonicalName,
      ...(display && display !== canonicalName && !otherObservedIdentity
        ? { catalogName: canonicalName }
        : {}),
    };
    if (selected.genericDishTie && !isCorrection) genericDishTies.add(match);
    matched.set(key, match);
  }
  return matched;
}
