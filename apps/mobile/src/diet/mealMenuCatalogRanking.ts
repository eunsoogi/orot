import type { MealMenuItem } from '@orot/domain';
import { foodSearchName } from '../nutritionReference/foodSearchName';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import {
  matchesAutomaticFoodIdentity,
  matchesExplicitNutritionVariant,
  matchesMealProductLabel,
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

export function rankMealCatalog(
  name: string,
  foods: readonly NutritionReferenceFood[],
  catalogServing: (food: NutritionReferenceFood) => MealMenuItem | undefined,
  genericCoffee: GenericLiquidCoffeeEvidence = [],
  prefer?: MenuExampleReference,
  brand?: string,
  baseName = name,
  deferredCheck?: DeferredPackageCheck,
): RankedMealFood | 'ambiguous' | undefined {
  let best: RankedMealFood | undefined;
  const incomplete = genericCoffee === 'incomplete';
  const coffeeRows = genericCoffee === 'incomplete' ? [] : genericCoffee;
  const genericCodes = new Set(coffeeRows.map(food => food.code));
  let learned: typeof best;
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
    if (!matchesAutomaticFoodIdentity(baseName, food)) continue;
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
      tiedWithDistinctFacts = false;
    } else if (score === best.score) {
      if (
        visibleName !== best.item.name ||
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
  if (
    tiedWithDistinctFacts ||
    (incomplete && (!best || best.score <= GENERIC_COFFEE_SCORE))
  )
    return 'ambiguous';
  // An owned reference can choose between otherwise interchangeable ties.
  return learned && best && best.score < 110 && learned.score === best.score
    ? learned
    : best;
}
