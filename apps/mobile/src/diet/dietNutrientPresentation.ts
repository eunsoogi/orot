import { displayNutrientValue, type MealNutrientTotal } from '@orot/domain';
import { t } from '../i18n';

export const dietMacroKeys = [
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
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
  mealsWithoutMenu = 0,
) {
  const coverage: string[] = [];
  if (total?.value != null && total.counted < total.foods)
    coverage.push(
      t('diet.nutrition.partial', {
        total: total.foods,
        count: total.counted,
      }),
    );
  if (total?.value != null && mealsWithoutMenu)
    coverage.push(
      t('diet.nutrition.missingMeals', { count: mealsWithoutMenu }),
    );
  return {
    amount:
      total?.value == null
        ? null
        : numberFormat.format(displayNutrientValue(key, total.value)),
    unit: nutrients[key],
    coverage,
    estimated: total?.includesAiEstimate === true,
  };
}

export function dietNutrientSummary(
  key: keyof typeof nutrients,
  total: MealNutrientTotal,
  mealsWithoutMenu = 0,
): string {
  const data = dietNutrientPresentation(key, total, mealsWithoutMenu);
  if (data.amount === null) return `— · ${t('diet.nutrition.missing')}`;
  return [
    `${data.amount} ${data.unit}`,
    ...data.coverage,
    ...(data.estimated ? [t('diet.nutrition.estimated')] : []),
  ].join(' · ');
}
