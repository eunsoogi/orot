import {
  emptyMealNutrients,
  MEAL_LIMITS,
  MEAL_NUTRIENT_KEYS,
  MealMenuItemSchema,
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

/** Validate a catalog snapshot for automatic linking without vetoing missing
 * nutrients. Source serving fields and null nutrient values remain unchanged. */
export function parseMealFoodSnapshot(
  result: MealFoodSearchResult,
): MealMenuItem | undefined {
  const parsed = MealMenuItemSchema.safeParse(mealFoodSnapshot(result));
  return parsed.success ? parsed.data : undefined;
}

export function hasLinkableMealFoodNutrition(item: MealMenuItem): boolean {
  return (
    item.foodRef !== null &&
    item.nutritionSource !== null &&
    MEAL_NUTRIENT_KEYS.some(key => item.nutrientsPerServing[key] !== null)
  );
}
