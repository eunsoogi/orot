import { t } from '../i18n';
import {
  mealLocalDate,
  mealNutritionTotals,
  displayNutrientValue,
  type MealEntry,
} from '@orot/domain';
import {
  formatDayHeading,
  partyLabel,
  slotLabel,
  menuSummary,
} from './dietFormat';
import { planMealExport, type MealExportChoice } from './mealPhotoExport';

export const defaultDisplay = {
  collage: true,
  slot: true,
  menu: true,
  party: false,
  nutrition: false,
  brand: true,
};
export type MealDisplay = typeof defaultDisplay;

// The upper line is reserved for source/coverage warnings so a long name cannot hide them.
function nutritionLines(meal: MealEntry) {
  const totals = mealNutritionTotals(meal.menuItems);
  if (!totals) return [];
  const keys = ['energyKcal', 'carbohydrateG', 'proteinG', 'fatG'] as const;
  const warnings = [
    totals.includesAiEstimate ? t('diet.share.estimate') : '',
    keys.some(k => totals[k].counted < totals.foods)
      ? t('diet.share.partial')
      : '',
  ];
  const values = keys.map((k, i) => {
    const value = totals[k].value;
    return (
      [
        t('diet.share.energy'),
        t('diet.share.carbs'),
        t('diet.share.protein'),
        t('diet.share.fat'),
      ][i] +
      ' ' +
      (value === null
        ? '—'
        : displayNutrientValue(k, value) + (i ? 'g' : 'kcal'))
    );
  });
  return [
    warnings.filter(Boolean).join(' · '),
    values.slice(0, 2).join(' · '),
    values.slice(2).join(' · '),
  ];
}

/** Only visible, explicitly enabled captions cross the bridge. Stamps always stay on. */
export function shareLayout(
  choices: readonly MealExportChoice[],
  options: MealDisplay,
) {
  const plan = planMealExport(choices);
  const days = new Set(
    choices.map(({ stored: { meal } }) =>
      mealLocalDate(meal.occurredAt, meal.utcOffsetMinutes),
    ),
  );
  const available =
    days.size === 1 && plan.items.length >= 2 && plan.items.length <= 9;
  const heading =
    available && options.collage ? formatDayHeading([...days][0]!) : '';
  const items = plan.items.map(item => {
    const meal = choices.find(choice => choice.photoIds.includes(item.id))!
      .stored.meal;
    const lines = [
      ...(options.nutrition ? nutritionLines(meal) : []),
      [
        heading && options.slot && slotLabel(meal.slot),
        options.party && partyLabel(meal.partySize),
        options.brand && t('diet.share.watermark'),
      ]
        .filter(Boolean)
        .join(' · '),
      options.menu ? menuSummary(meal)?.replace(/[\r\n]+/g, ' ') : null,
    ].filter(Boolean);
    return { ...item, heading, caption: lines.join('\n') };
  });
  return { ...plan, available, heading, items };
}
