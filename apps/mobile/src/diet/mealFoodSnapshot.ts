import {
  calculateMealFoodAmount,
  hasLegacyMealShareMismatch,
  initialMealFoodAmount,
} from './mealFoodPortion';
import {
  emptyMealNutrients,
  MEAL_LIMITS,
  MEAL_NUTRIENT_KEYS,
  MealNutrientValuesSchema,
  storedNutrientValue,
  type MealMenuItem,
  type MealNutrientValues,
} from '@orot/domain';
import type { NutritionReferenceFood } from '../nutritionReference/nutritionReferenceSearch';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import type { MealFoodSearchResult } from './mealFoodSearch';

type Serving = Pick<
  MealMenuItem,
  'servingAmount' | 'servingLabel' | 'servingUnit'
>;
type MeasuredServing = { amount: number; unit: 'g' | 'ml' };

function measuredServing(text: string | null): MeasuredServing | null {
  const match = text
    ?.normalize('NFKC')
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(g|ml)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  return amount > 0 && amount <= 100_000 && (unit === 'g' || unit === 'ml')
    ? { amount, unit }
    : null;
}

function servingFields(serving: MeasuredServing): Serving {
  return {
    servingAmount: serving.amount,
    servingUnit: serving.unit,
    servingLabel: `${serving.amount} ${mealFoodUnitLabel(serving.unit)}`,
  };
}

function scaleNutrients(
  food: NutritionReferenceFood,
  ratio: number,
): MealNutrientValues {
  const nutrients = emptyMealNutrients();
  for (const key of MEAL_NUTRIENT_KEYS) {
    const value = food.nutrients[key];
    nutrients[key] = storedNutrientValue(value === null ? null : value * ratio);
  }
  return nutrients;
}

/** A public serving needs a known unit and basis before any quantity can be rescaled. */
function publicServing(food: NutritionReferenceFood): Serving & {
  nutrientsPerServing: MealNutrientValues;
} {
  const basis = measuredServing(food.nutrientBasis);
  if (!basis) {
    return {
      servingAmount: null,
      servingUnit: null,
      servingLabel: food.nutrientBasis?.trim().slice(0, 30) || '1인분',
      nutrientsPerServing: emptyMealNutrients(),
    };
  }
  const options =
    food.kind === 'raw'
      ? [basis]
      : [
          measuredServing(food.servingReference),
          measuredServing(food.foodWeight),
          basis,
        ];

  for (const serving of options) {
    if (!serving || serving.unit !== basis.unit) continue;
    const nutrients = MealNutrientValuesSchema.safeParse(
      scaleNutrients(food, serving.amount / basis.amount),
    );
    if (nutrients.success) {
      return { ...servingFields(serving), nutrientsPerServing: nutrients.data };
    }
  }

  // If a source value falls outside the stored range, omit that value only.
  const original = scaleNutrients(food, 1);
  for (const key of MEAL_NUTRIENT_KEYS) {
    if (!MealNutrientValuesSchema.shape[key].safeParse(original[key]).success)
      original[key] = null;
  }
  return { ...servingFields(basis), nutrientsPerServing: original };
}

/** Local recognition carries the winning row's canonical name for exact deduplication.
 * The completion step consumes it; it is never part of the saved menu item. */
export type MealMenuCatalogMatch = MealMenuItem & {
  readonly catalogName?: string;
};

/** Make the saved item independent of edits, deletes, and later public DB updates. */
export function mealFoodSnapshot(result: MealFoodSearchResult): MealMenuItem {
  const { food } = result;
  const base = {
    name: food.name
      .slice(0, MEAL_LIMITS.menuNameLength)
      .replace(/[\uD800-\uDBFF]$/u, '')
      .trim(),
    nameSource: 'manual' as const,
    portion: 1,
    sharePeople: null,
    shareTotal: null,
  };
  if (result.kind === 'custom') {
    return {
      ...base,
      servingLabel: result.food.servingLabel,
      servingAmount: result.food.servingAmount,
      servingUnit: result.food.servingUnit,
      nutritionSource: result.food.source,
      foodRef: { kind: 'custom_food', id: result.food.id },
      nutrientsPerServing: { ...result.food.nutrients },
    };
  }
  return {
    ...base,
    ...publicServing(result.food),
    nutritionSource: 'official_db',
    foodRef: {
      kind: 'official_db',
      code: result.food.code,
      dataVersion: result.food.dataVersion,
    },
  };
}

/** Only a changed serving or nutrient makes the snapshot the person's own estimate. */
export function editMealFoodSnapshot(
  previous: MealMenuItem,
  edited: MealMenuItem,
): MealMenuItem {
  const nutritionChanged =
    previous.servingLabel !== edited.servingLabel ||
    previous.servingAmount !== edited.servingAmount ||
    previous.servingUnit !== edited.servingUnit ||
    MEAL_NUTRIENT_KEYS.some(
      key =>
        previous.nutrientsPerServing[key] !== edited.nutrientsPerServing[key],
    );
  return {
    ...previous,
    name: edited.name,
    nameSource: edited.name === previous.name ? previous.nameSource : 'manual',
    ...(nutritionChanged
      ? {
          servingLabel: edited.servingLabel,
          servingAmount: edited.servingAmount,
          servingUnit: edited.servingUnit,
          nutrientsPerServing: edited.nutrientsPerServing,
          nutritionSource: 'user_custom' as const,
          foodRef: null,
        }
      : {}),
  };
}

/** A name-only AI item can acquire a food reference without changing its meal amount. */
export function canLinkMealFoodNutrition(item: MealMenuItem): boolean {
  return (
    item.nameSource === 'ai' &&
    item.foodRef === null &&
    item.nutritionSource === null
  );
}

export function hasLinkableMealFoodNutrition(item: MealMenuItem): boolean {
  return (
    item.foodRef !== null &&
    item.nutritionSource !== null &&
    MEAL_NUTRIENT_KEYS.some(key => item.nutrientsPerServing[key] !== null)
  );
}

/** Attach the reference serving and nutrition without touching what the
 * person already named, measured, or apportioned for this meal. */
export function linkMealFoodSnapshot(
  previous: MealMenuItem,
  snapshot: MealMenuItem,
): MealMenuItem | null {
  const { name, nameSource, enteredQuantity } = previous;
  let { portion, sharePeople, shareTotal } = previous;
  if (enteredQuantity && enteredQuantity.unit !== 'servings') {
    // A reference can rebase a recorded amount only in its exact dimension.
    if (
      snapshot.servingUnit !== enteredQuantity.unit ||
      (previous.servingUnit !== null &&
        previous.servingUnit !== enteredQuantity.unit) ||
      hasLegacyMealShareMismatch(previous)
    )
      return null;
    const draft = initialMealFoodAmount(previous);
    if (previous.servingAmount !== null) {
      const prior = calculateMealFoodAmount(previous, draft, sharePeople);
      if (
        !prior ||
        prior.portion !== portion ||
        prior.sharePeople !== sharePeople ||
        prior.shareTotal !== shareTotal
      )
        return null;
    } else if (sharePeople !== null || shareTotal !== null) {
      // No original serving explains a historical split without a denominator.
      return null;
    }
    const compatible = calculateMealFoodAmount(snapshot, draft, sharePeople);
    if (!compatible) return null;
    ({ portion, sharePeople, shareTotal } = compatible);
  }
  return {
    ...snapshot,
    name,
    nameSource,
    portion,
    sharePeople,
    shareTotal,
    ...(enteredQuantity ? { enteredQuantity } : {}),
  };
}
