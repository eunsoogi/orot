import {
  MEAL_NUTRIENT_KEYS,
  type CustomFood,
  type MealNutrientKey,
} from '@orot/domain';
import { t } from '../i18n';
import { mealFoodUnitLabel } from './mealFoodDisplay';
import type { MealFoodAmountUnit } from './mealFoodPortion';
import { manualFoodEntry, numberOrNull } from './mealFoodManualEntry';

// Decimal-pad inputs use plain decimals, including older tiny positive quantities.
const decimal = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumSignificantDigits: 21,
});

export function initialSavedFoodBasis(original?: CustomFood) {
  if (original?.servingUnit && original.servingAmount !== null)
    return {
      unit: original.servingUnit,
      quantity: decimal.format(original.servingAmount),
    };
  // Only recognize the app's exact localized serving pattern, not arbitrary legacy labels.
  const marker = 123456789;
  const template = t('diet.food.portionCount', { portion: marker });
  const [start, end] = template.split(String(marker));
  const label = original?.servingLabel;
  const text =
    label &&
    start !== undefined &&
    end !== undefined &&
    label.startsWith(start) &&
    label.endsWith(end)
      ? label.slice(start.length, label.length - end.length)
      : '';
  const match = /^[0-9]+(?:[.,][0-9]+)?$/u.test(text) ? text : undefined;
  return {
    unit: 'servings' as const,
    quantity: match ?? (original ? '' : '1'),
  };
}

type Fields = {
  name: string;
  unit: MealFoodAmountUnit;
  quantity: string;
  nutrients: Partial<Record<MealNutrientKey, string>>;
};

export function resolveSavedFoodBasis(
  fields: Pick<Fields, 'unit' | 'quantity'>,
  original?: CustomFood,
) {
  const before = initialSavedFoodBasis(original);
  const amount = numberOrNull(fields.quantity);
  const sameBasis =
    original &&
    before.unit === fields.unit &&
    numberOrNull(before.quantity) === amount;
  if (
    !sameBasis &&
    (amount === null ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100_000)
  )
    return null;
  const unit = fields.unit;
  // A serving-count basis is a label, not a mass/volume measurement.
  const label = sameBasis
    ? original.servingLabel
    : unit === 'servings'
      ? t('diet.food.portionCount', { portion: decimal.format(amount!) })
      : `${decimal.format(amount!)} ${mealFoodUnitLabel(unit)}`;
  return { label, sameBasis, unit };
}

export function savedFoodEntry(
  fields: Fields,
  id: string,
  now: string,
  original?: CustomFood,
  basis = resolveSavedFoodBasis(fields, original),
) {
  if (!basis) return null;
  const { label, sameBasis, unit } = basis;
  const draft = manualFoodEntry(
    {
      name: fields.name,
      servingLabel: label,
      servingAmount: unit === 'servings' ? '' : fields.quantity,
      servingUnit: unit === 'servings' ? 'g' : unit,
      nutrients: fields.nutrients,
    },
    id,
    now,
    original,
  );
  if (
    draft &&
    original &&
    sameBasis &&
    MEAL_NUTRIENT_KEYS.every(
      k => draft.food.nutrients[k] === original.nutrients[k],
    )
  ) {
    draft.food.source = original.source;
    draft.food.estimatedBy = original.estimatedBy;
  }
  return draft;
}
