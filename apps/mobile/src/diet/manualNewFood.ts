import {
  MEAL_NUTRIENT_KEYS,
  MealMenuItemSchema,
  storedNutrientValue,
  type MealNutrientKey,
} from '@orot/domain';
import { t } from '../i18n';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import {
  calculateMealFoodAmount,
  type MealFoodAmountUnit,
} from './mealFoodPortion';
import { manualFoodEntry, numberOrNull } from './mealFoodManualEntry';
import { mealFoodSnapshot } from './mealFoodSnapshot';

export type NewManualFoodFields = {
  name: string;
  quantity: string;
  unit: MealFoodAmountUnit;
  nutrients: Partial<Record<MealNutrientKey, string>>;
};

function toStoredNutrient(text: string | undefined, count: number) {
  const value = numberOrNull(text);
  if (value === null) return '';
  const perServing = storedNutrientValue(value / count)!;
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    Math.abs(value * 100 - Math.round(value * 100)) >= 1e-6
  )
    return 'invalid';
  if (Math.abs(perServing * count - value) >= 1e-6) return 'precision';
  return String(perServing);
}

/** An entered weight/volume is the full basis, not a conversion to servings.
 * The legacy catalog represents a serving as one unit; serve-count nutrition
 * is normalized only when the stored precision can recover the exact total. */
export function newManualFood(
  fields: NewManualFoodFields,
  id: string,
  now: string,
  people: number,
  keep: boolean,
) {
  const value = numberOrNull(fields.quantity);
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const portionUnit = fields.unit === 'servings';
  if (portionUnit && Math.abs(value * 100 - Math.round(value * 100)) >= 1e-6)
    return null;
  const measuredUnit = fields.unit === 'ml' ? 'ml' : 'g';
  const nutrients: NewManualFoodFields['nutrients'] = {};
  for (const key of MEAL_NUTRIENT_KEYS) {
    const stored = toStoredNutrient(
      fields.nutrients[key],
      portionUnit ? value : 1,
    );
    if (stored === 'precision')
      return { status: 'precision', nutrient: key } as const;
    nutrients[key] = stored;
  }
  const entry = manualFoodEntry(
    {
      name: fields.name,
      servingAmount: portionUnit ? '' : fields.quantity,
      servingUnit: measuredUnit,
      servingLabel: portionUnit
        ? t('diet.food.servingDefault')
        : `${value} ${mealFoodUnitLabel(measuredUnit)}`,
      nutrients,
    },
    id,
    now,
  );
  if (!entry) return null;
  const item = mealFoodSnapshot({ kind: 'custom', food: entry.food });
  const portion = calculateMealFoodAmount(
    item,
    { text: fields.quantity, unit: fields.unit },
    people > 1 ? people : null,
  );
  if (!portion) return null;
  const parsed = MealMenuItemSchema.safeParse({
    ...item,
    ...portion,
    enteredQuantity: { unit: fields.unit, value },
    foodRef: keep ? item.foodRef : null,
  });
  return parsed.success
    ? {
        status: 'ready' as const,
        item: parsed.data,
        custom: keep ? entry.food : undefined,
        inconsistent: entry.inconsistent,
      }
    : null;
}
