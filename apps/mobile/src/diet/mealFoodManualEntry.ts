import {
  CustomFoodSchema,
  MEAL_NUTRIENT_KEYS,
  normalizeFoodName,
  type CustomFood,
  type MealNutrientKey,
} from '@orot/domain';

export type ManualFoodFields = {
  name: string;
  servingLabel: string;
  servingAmount: string;
  servingUnit: 'g' | 'ml';
  nutrients: Partial<Record<MealNutrientKey, string>>;
};

export function numberOrNull(value: string | undefined) {
  const text = value?.trim();
  if (!text) return null;
  return /^\d*(?:[.,]\d+)?$/u.test(text) ? Number(text.replace(',', '.')) : NaN;
}

/** Validation matches the persisted schema, including the difference between blank and zero. */
export function manualFoodEntry(
  fields: ManualFoodFields,
  id: string,
  now: string,
  original?: CustomFood,
) {
  if (!normalizeFoodName(fields.name)) return null;
  const servingAmount = numberOrNull(fields.servingAmount);
  const next = CustomFoodSchema.safeParse({
    id,
    name: fields.name,
    servingLabel: fields.servingLabel,
    servingAmount,
    servingUnit: servingAmount === null ? null : fields.servingUnit,
    nutrients: Object.fromEntries(
      MEAL_NUTRIENT_KEYS.map(key => [key, numberOrNull(fields.nutrients[key])]),
    ),
    source: 'user_custom',
    estimatedBy: null,
    createdAt: original?.createdAt ?? now,
    updatedAt: now,
    lastUsedAt: original?.lastUsedAt ?? null,
  });
  if (!next.success) return null;

  const { energyKcal, carbohydrateG, proteinG, fatG, sugarsG } =
    next.data.nutrients;
  const macros =
    carbohydrateG !== null && proteinG !== null && fatG !== null
      ? carbohydrateG * 4 + proteinG * 4 + fatG * 9
      : null;
  const inconsistent =
    (sugarsG !== null && carbohydrateG !== null && sugarsG > carbohydrateG) ||
    (energyKcal !== null &&
      macros !== null &&
      Math.abs(energyKcal - macros) > macros * 0.3);
  return { food: next.data, inconsistent };
}
