import { z } from 'zod';

/**
 * Nutrient values stored for one serving of a food. Every value may be null:
 * null means "not recorded", never zero. A stored zero means the source said zero.
 * Values are kept to two decimal places; rounding for display happens only on screen.
 */
export const MEAL_NUTRIENT_KEYS = [
  'energyKcal',
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
  'sodiumMg',
  'fiberG',
  'saturatedFatG',
  'transFatG',
  'cholesterolMg',
] as const;
export type MealNutrientKey = (typeof MEAL_NUTRIENT_KEYS)[number];

/** Per-serving upper bounds that reject obviously impossible manual or model input. */
const NUTRIENT_MAXIMUM: Record<MealNutrientKey, number> = {
  energyKcal: 5_000,
  carbohydrateG: 1_000,
  proteinG: 1_000,
  fatG: 1_000,
  sugarsG: 1_000,
  sodiumMg: 50_000,
  fiberG: 1_000,
  saturatedFatG: 1_000,
  transFatG: 1_000,
  cholesterolMg: 50_000,
};

const hasAtMostTwoDecimals = (value: number) =>
  Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

function nutrientValueSchema(key: MealNutrientKey) {
  return z
    .number()
    .finite()
    .min(0)
    .max(NUTRIENT_MAXIMUM[key])
    .refine(hasAtMostTwoDecimals, 'Nutrient values keep at most two decimal places.')
    .nullable();
}

export const MealNutrientValuesSchema = z.strictObject(
  Object.fromEntries(MEAL_NUTRIENT_KEYS.map((key) => [key, nutrientValueSchema(key)])) as {
    [Key in MealNutrientKey]: ReturnType<typeof nutrientValueSchema>;
  },
);
export type MealNutrientValues = z.infer<typeof MealNutrientValuesSchema>;

/** A value set with every nutrient unknown; used for name-only foods. */
export function emptyMealNutrients(): MealNutrientValues {
  return Object.fromEntries(MEAL_NUTRIENT_KEYS.map((key) => [key, null])) as MealNutrientValues;
}

/** Round a computed value to the two stored decimals without turning null into zero. */
export function storedNutrientValue(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

/** Where the current numbers came from: who decided the value that is shown now. */
export const MealNutritionSourceSchema = z.enum(['official_db', 'ai_estimated', 'user_custom']);
export type MealNutritionSource = z.infer<typeof MealNutritionSourceSchema>;
