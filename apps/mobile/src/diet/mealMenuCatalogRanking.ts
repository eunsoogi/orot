import type { MealMenuItem } from '@orot/domain';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  matchesAutomaticFoodIdentity,
  matchesExplicitNutritionVariant,
  matchesMealProductLabel,
  mealProductKey,
} from './mealMenuCatalogLabel';
import { catalogSimilarity } from './mealMenuCatalogSimilarity';
import {
  isGenericPackagedSnack,
  mealSnackCatalogScore,
} from './mealSnackCatalogIdentity';
import {
  sameExampleReference,
  type MenuExampleReference,
} from './mealMenuExamples';
import {
  automaticCatalogDisplayName,
  isGenericLiquidCoffeeReference,
  type GenericLiquidCoffeeEvidence,
} from './mealMenuCatalogSearch';
import { isUnverifiedPackageLink } from './mealMenuCatalogVerifySinglePhoto';
import { samePrintedReferenceFacts } from './mealMenuCatalogPrintedNutrition';
import type { DeferredPackageCheck } from './mealMenuCatalogPrintedEvidence';

const GENERIC_COFFEE_SCORE = 89;

interface RankedMealFood {
  score: number;
  item: MealMenuItem;
  food: NutritionReferenceFood;
}

/** A visual example may disambiguate ordinary dishes, not an unresolved SKU. */
function ordinaryDishVariants(top: readonly RankedMealFood[]): boolean {
  const names = new Map<string, NutritionReferenceFood>();
  for (const { food, item } of top) {
    if (food.kind !== 'dish' || food.manufacturer !== null) return false;
    const name = foodSearchName(item.name);
    const seen = names.get(name);
    if (seen && !samePrintedReferenceFacts(food, seen)) return false;
    names.set(name, food);
  }
  return names.size > 1;
}

/** A raw retail title can differ only in its normalized spelling. Display fallback cannot erase product qualifiers from the source labels. */
function sameRecognizedRetailTitle(
  name: string,
  left: RankedMealFood,
  right: RankedMealFood,
): boolean {
  if (left.food.kind !== 'processed' || right.food.kind !== 'processed')
    return false;
  const exact = mealProductKey(name);
  return (
    exact.length >= 2 &&
    mealProductKey(left.food.name) === exact &&
    mealProductKey(right.food.name) === exact
  );
}

export function rankMealCatalog(
  name: string,
  foods: readonly NutritionReferenceFood[],
  catalogServing: (food: NutritionReferenceFood) => MealMenuItem | undefined,
  genericCoffee: GenericLiquidCoffeeEvidence = [],
  prefer?: MenuExampleReference,
  brand?: string,
  baseName = name,
  deferredCheck?: DeferredPackageCheck,
): RankedMealFood | 'ambiguous' | 'ordinary-dish-tie' | undefined {
  let best: RankedMealFood | undefined;
  const incomplete = genericCoffee === 'incomplete';
  const coffeeRows = genericCoffee === 'incomplete' ? [] : genericCoffee;
  const genericCodes = new Set(coffeeRows.map(food => food.code));
  let learned: typeof best;
  let top: RankedMealFood[] = [];
  let tiedWithDistinctFacts = false;
  const rolls = foodSearchName(name).endsWith('김밥');
  const seen = new Set<string>();
  const exactKey = foodSearchName(baseName);
  // Generic category labels do not identify a packaged product or flavor.
  const needsProductProof = !brand && isGenericPackagedSnack(baseName);
  for (const food of [...foods, ...coffeeRows]) {
    if (
      seen.has(food.code) ||
      (incomplete && isGenericLiquidCoffeeReference(food))
    )
      continue;
    seen.add(food.code);
    if (
      deferredCheck &&
      isUnverifiedPackageLink(food, [name, baseName], brand, deferredCheck)
    )
      continue;
    if (!matchesAutomaticFoodIdentity(baseName, food, name)) continue;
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
    const genericCandidate = genericCodes.has(food.code);
    if (!match && !genericCandidate) continue;
    const item = catalogServing(food);
    if (!item) continue;
    const genericScore =
      genericCandidate && item.servingUnit === 'ml' ? GENERIC_COFFEE_SCORE : 0;
    if (!match && !genericScore) continue;
    const score =
      Math.max(match, genericScore) +
      (rolls && item.servingUnit === 'g' ? 2 : 0);
    const visibleName =
      genericScore && genericScore >= match
        ? baseName
        : automaticCatalogDisplayName(
            baseName,
            item.name,
            food,
            brand,
            snack !== undefined,
          );
    const selected = { score, item: { ...item, name: visibleName }, food };
    if (!best || score > best.score) {
      best = selected;
      top = [selected];
      tiedWithDistinctFacts = false;
    } else if (score === best.score) {
      top.push(selected);
      if (
        (visibleName !== best.item.name &&
          !sameRecognizedRetailTitle(baseName, selected, best)) ||
        !samePrintedReferenceFacts(food, best.food)
      )
        tiedWithDistinctFacts = true;
      else if (food.code < best.food.code) best = selected;
    }
    if (prefer && sameExampleReference(item.foodRef, prefer))
      learned = selected;
  }
  // An incomplete generic cohort cannot be selected through an overlapping
  // lower-scoring ordinary fallback. Preserve a separately stronger match.
  if (incomplete && (!best || best.score <= GENERIC_COFFEE_SCORE))
    return 'ambiguous';
  if (tiedWithDistinctFacts) {
    if (
      brand ||
      deferredCheck ||
      incomplete ||
      !best ||
      best.score >= 110 ||
      !ordinaryDishVariants(top)
    )
      return 'ambiguous';
    return learned?.score === best.score ? learned : 'ordinary-dish-tie';
  }
  // An owned reference can choose between otherwise interchangeable ties.
  return learned && best && best.score < 110 && learned.score === best.score
    ? learned
    : best;
}
