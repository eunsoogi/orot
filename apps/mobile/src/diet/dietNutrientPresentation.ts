import { displayNutrientValue, type MealNutrientTotal } from '@orot/domain';
import { t } from '../i18n';

export const dietMacroKeys = [
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
] as const;

/** Drawn and spoken order of a nutrition total: calories, then the others. */
export const dietNutrientKeys = [
  'energyKcal',
  ...dietMacroKeys,
  'sodiumMg',
] as const;

const nutrients = {
  energyKcal: 'kcal',
  carbohydrateG: 'g',
  proteinG: 'g',
  fatG: 'g',
  sugarsG: 'g',
  sodiumMg: 'mg',
} as const;
const numberFormat = new Intl.NumberFormat('ko-KR', {
  maximumFractionDigits: 1,
});

export function dietNutrientPresentation(
  key: keyof typeof nutrients,
  total?: MealNutrientTotal,
) {
  return {
    amount:
      total?.value == null
        ? null
        : numberFormat.format(displayNutrientValue(key, total.value)),
    unit: nutrients[key],
    estimated: total?.includesAiEstimate === true,
  };
}

export function dietNutrientSummary(
  key: keyof typeof nutrients,
  total: MealNutrientTotal,
): string {
  const data = dietNutrientPresentation(key, total);
  if (data.amount === null) return `— ${t('diet.nutrition.missing')}`;
  return [
    `${data.amount} ${data.unit}`,
    ...(data.estimated ? [t('diet.nutrition.estimated')] : []),
  ].join(' ');
}

/** Same short qualifiers for the visible list cell and its grouped spoken label. */
export function dietCompactNutrientNotes(
  nutrient: ReturnType<typeof dietNutrientPresentation>,
) {
  return nutrient.amount !== null && nutrient.estimated
    ? [t('diet.overview.estimated')]
    : [];
}
