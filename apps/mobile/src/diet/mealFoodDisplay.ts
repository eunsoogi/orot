import {
  displayNutrientValue,
  eatenNutrientValue,
  type MealMenuItem,
} from '@orot/domain';
import { t } from '../i18n';
import { hasLegacyMealShareMismatch } from './mealFoodPortion';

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
): string {
  const quantity = item.enteredQuantity;
  const physical = quantity?.unit === 'ml' || quantity?.unit === 'g';
  const legacy = hasLegacyMealShareMismatch(item);
  const value = legacy
    ? physical
      ? item.servingUnit === quantity.unit && item.servingAmount !== null
        ? Number((item.portion * item.servingAmount).toPrecision(8))
        : undefined
      : item.portion
    : quantity && item.sharePeople && item.sharePeople > 1
      ? Number((quantity.value / item.sharePeople).toPrecision(8))
      : quantity?.value;
  if (!quantity || value === undefined)
    return t('diet.food.portionCount', { portion: item.portion });
  return quantity.unit === 'servings'
    ? t('diet.food.portionCount', { portion: value })
    : `${value} ${spoken ? t(quantity.unit === 'ml' ? 'diet.food.unitMilliliters' : 'diet.food.unitGrams') : mealFoodUnitLabel(quantity.unit)}`;
}
