import {
  displayNutrientValue,
  eatenNutrientValue,
  type MealMenuItem,
} from '@orot/domain';
import { t } from '../i18n';
import {
  hasLegacyMealShareMismatch,
  type MealFoodAmountUnit,
} from './mealFoodPortion';

export function mealFoodUnitLabel(unit: 'g' | 'ml'): 'g' | 'mL' {
  return unit === 'ml' ? 'mL' : 'g';
}

export function mealFoodServingLabel(item: MealMenuItem): string {
  if (
    item.foodRef?.kind === 'official_db' &&
    item.servingAmount !== null &&
    item.servingUnit === 'ml' &&
    item.servingLabel === `${item.servingAmount} ml`
  ) {
    return `${item.servingAmount} mL`;
  }
  return item.servingLabel;
}

export function mealFoodSourceLabel(
  source: MealMenuItem['nutritionSource'],
): string {
  return source ? t(`diet.food.source.${source}`) : t('diet.nutrition.missing');
}

export function mealFoodEnergyLabel(
  item: MealMenuItem,
  spoken = false,
): string {
  const energy = eatenNutrientValue(item, 'energyKcal');
  if (energy === null) return spoken ? t('diet.nutrition.missing') : '—';
  const value = displayNutrientValue('energyKcal', energy);
  return spoken ? t('diet.food.spokenEnergy', { value }) : `${value} kcal`;
}

/** The menu presents what this person ate. The editor opens the original total. */
export function mealFoodPortionLabel(
  item: MealMenuItem,
  spoken = false,
  previewUnit?: MealFoodAmountUnit,
): string {
  const quantity = item.enteredQuantity;
  const legacy = hasLegacyMealShareMismatch(item);
  // A legacy unit-only preview is not an authored, stored quantity.
  const unit = quantity?.unit ?? (legacy ? previewUnit : undefined);
  const physical = unit === 'ml' || unit === 'g';
  const value = legacy
    ? physical
      ? item.servingUnit === unit && item.servingAmount !== null
        ? Number((item.portion * item.servingAmount).toPrecision(8))
        : undefined
      : item.portion
    : quantity && item.sharePeople && item.sharePeople > 1
      ? Number((quantity.value / item.sharePeople).toPrecision(8))
      : quantity?.value;
  if (!unit || value === undefined)
    return t('diet.food.portionCount', { portion: item.portion });
  return unit === 'servings'
    ? t('diet.food.portionCount', { portion: value })
    : `${value} ${spoken ? t(unit === 'ml' ? 'diet.food.unitMilliliters' : 'diet.food.unitGrams') : mealFoodUnitLabel(unit)}`;
}
