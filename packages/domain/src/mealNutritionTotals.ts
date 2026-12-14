import { MEAL_NUTRIENT_KEYS, type MealNutrientKey } from './mealNutrients';
import { MEAL_LIMITS, type MealMenuItem } from './meals';

/**
 * Nutrition totals for a meal or a day. Each nutrient is counted on its own:
 * unknown values are skipped, never treated as zero, and the result says how
 * many foods it is based on. The totals carry no targets or judgements.
 */
export interface MealNutrientTotal {
  /** Sum over foods with a known value, kept to two decimals; null when none is known. */
  readonly value: number | null;
  /** Foods whose value for this nutrient was known. */
  readonly counted: number;
  /** All foods in the total. */
  readonly foods: number;
  /** True when an AI-estimated value contributed to this sum. */
  readonly includesAiEstimate: boolean;
}

export type MealNutritionTotals = {
  readonly [Key in MealNutrientKey]: MealNutrientTotal;
} & {
  readonly foods: number;
  /** Recorded meals whose menu is empty; do not assume they provided zero nutrients. */
  readonly mealsWithoutMenu?: number;
  /** True when any AI-estimated value contributed to any nutrient. */
  readonly includesAiEstimate: boolean;
};

/**
 * Recover the exact personal share only when its group inputs explain the
 * rounded stored portion. Direct edits and inconsistent legacy rows keep
 * their stored portion as the source of truth.
 */
export function effectiveMealPortion(
  item: Pick<MealMenuItem, 'portion' | 'sharePeople' | 'shareTotal'>,
): number {
  const { portion, sharePeople, shareTotal } = item;
  if (
    sharePeople === null ||
    !Number.isInteger(sharePeople) ||
    sharePeople < 2 ||
    sharePeople > MEAL_LIMITS.partySizeMaximum ||
    shareTotal === null ||
    !Number.isFinite(shareTotal) ||
    shareTotal <= 0 ||
    shareTotal > 100 ||
    portion < MEAL_LIMITS.portionMinimum ||
    portion > MEAL_LIMITS.portionMaximum
  ) {
    return portion;
  }
  const exact = shareTotal / sharePeople;
  return Math.round(exact * 100) / 100 === portion ? exact : portion;
}

/** What one person ate of one food: the per-serving snapshot times the portion. */
export function eatenNutrientValue(item: MealMenuItem, key: MealNutrientKey): number | null {
  const perServing = item.nutrientsPerServing[key];
  return perServing === null ? null : perServing * effectiveMealPortion(item);
}

/**
 * Totals for a list of foods. Returns null when there are no foods, because a
 * meal recorded with photos only has no nutrition line at all.
 */
export function mealNutritionTotals(items: readonly MealMenuItem[]): MealNutritionTotals | null {
  if (items.length === 0) return null;
  let anyAi = false;
  const entries = MEAL_NUTRIENT_KEYS.map((key) => {
    let sum = 0;
    let counted = 0;
    let ai = false;
    for (const item of items) {
      const value = eatenNutrientValue(item, key);
      if (value === null) continue;
      sum += value;
      counted += 1;
      if (item.nutritionSource === 'ai_estimated') ai = true;
    }
    anyAi ||= ai;
    const total: MealNutrientTotal = {
      value: counted === 0 ? null : Math.round(sum * 100) / 100,
      counted,
      foods: items.length,
      includesAiEstimate: ai,
    };
    return [key, total] as const;
  });
  return {
    ...(Object.fromEntries(entries) as { [Key in MealNutrientKey]: MealNutrientTotal }),
    foods: items.length,
    includesAiEstimate: anyAi,
  };
}

/** A day's totals use the same rules over every food of every meal that day. */
export function dayNutritionTotals(
  meals: readonly { readonly menuItems: readonly MealMenuItem[] }[],
): MealNutritionTotals | null {
  const totals = mealNutritionTotals(meals.flatMap((meal) => meal.menuItems));
  if (!totals) return null;
  const mealsWithoutMenu = meals.filter((meal) => meal.menuItems.length === 0).length;
  return mealsWithoutMenu ? { ...totals, mealsWithoutMenu } : totals;
}

/**
 * Display rounding (screens only): kcal and mg as integers; grams with one
 * decimal below 10 and as integers from 10. Stored values are never rounded.
 */
export function displayNutrientValue(key: MealNutrientKey, value: number): number {
  if (key === 'energyKcal' || key.endsWith('Mg') || value >= 10) return Math.round(value);
  return Math.round(value * 10) / 10;
}
