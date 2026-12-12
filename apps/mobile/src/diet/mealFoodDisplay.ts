import {
  displayNutrientValue,
  eatenNutrientValue,
  type MealMenuItem,
} from '@orot/domain';
import { t } from '../i18n';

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
