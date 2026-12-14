import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';

type Portion = Pick<MealMenuItem, 'portion' | 'sharePeople' | 'shareTotal'>;
type ServingUnit = NonNullable<MealMenuItem['servingUnit']>;

/** A direct portion edit replaces any previous shared calculation. */
export function directMealPortion(portion: number): Portion | null {
  if (
    !Number.isFinite(portion) ||
    portion < MEAL_LIMITS.portionMinimum ||
    portion > MEAL_LIMITS.portionMaximum ||
    Math.abs(portion * 100 - Math.round(portion * 100)) >= 1e-6
  ) {
    return null;
  }
  return { portion, sharePeople: null, shareTotal: null };
}

/** Mass and volume convert only against a matching unit. No food density is inferred. */
export function measuredMealPortion(
  serving: Pick<MealMenuItem, 'servingAmount' | 'servingUnit'>,
  amount: number,
  unit: ServingUnit,
): Portion | null {
  if (serving.servingAmount === null || unit !== serving.servingUnit)
    return null;
  return directMealPortion(
    Math.round((amount / serving.servingAmount) * 100) / 100,
  );
}

/** Persist the inputs alongside the rounded portion for an explicit later recalculation. */
export function sharedMealPortion(
  total: number,
  people: number,
): Portion | null {
  if (
    !Number.isFinite(total) ||
    total <= 0 ||
    total > 100 ||
    !Number.isInteger(people) ||
    people < 1 ||
    people > MEAL_LIMITS.partySizeMaximum
  ) {
    return null;
  }
  const result = directMealPortion(Math.round((total / people) * 100) / 100);
  return result ? { ...result, shareTotal: total, sharePeople: people } : null;
}

/** Recalculate all shared items together or keep their saved portions if any would become invalid. */
export function recalculateSharedMeal(
  meal: MealEntry,
  people: number,
): MealEntry | null {
  const menuItems: MealMenuItem[] = [];
  for (const item of meal.menuItems) {
    if (item.shareTotal === null) {
      menuItems.push(item);
      continue;
    }
    const portion = sharedMealPortion(item.shareTotal, people);
    if (!portion) return null;
    menuItems.push({ ...item, ...portion });
  }
  return { ...meal, menuItems };
}

export type MealFoodAmountUnit = 'servings' | ServingUnit;
export type MealFoodAmountDraft = Readonly<{
  text: string;
  unit: MealFoodAmountUnit;
}>;

export function mealFoodAmountUnits(
  item: Pick<MealMenuItem, 'servingAmount' | 'servingUnit'>,
): readonly MealFoodAmountUnit[] {
  return item.servingAmount &&
    Number.isFinite(item.servingAmount) &&
    item.servingUnit
    ? ['servings', item.servingUnit]
    : ['servings'];
}

function positiveDecimal(text: string) {
  const value = text.trim();
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) return null;
  const numeric = Number(value.replace(',', '.'));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function asServings(item: MealMenuItem, draft: MealFoodAmountDraft) {
  const quantity = positiveDecimal(draft.text);
  if (quantity === null || !mealFoodAmountUnits(item).includes(draft.unit))
    return null;
  return draft.unit === 'servings' ? quantity : quantity / item.servingAmount!;
}

export function displayMealFoodAmount(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  unit: MealFoodAmountUnit,
) {
  if (draft.unit === unit) return draft.text;
  const servings = asServings(item, draft);
  if (servings === null || !mealFoodAmountUnits(item).includes(unit)) return '';
  const equivalent =
    unit === 'servings' ? servings : servings * item.servingAmount!;
  if (!Number.isFinite(equivalent)) return '';
  // Only display is rounded: changing unit never mutates the typed basis.
  return String(Number(equivalent.toPrecision(8)));
}

export function calculateMealFoodAmount(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  people: number | null,
) {
  const quantity = asServings(item, draft);
  if (quantity === null) return null;
  if (people !== null && people !== 1)
    return sharedMealPortion(quantity, people);
  const direct = directMealPortion(
    draft.unit === 'servings' ? quantity : Math.round(quantity * 100) / 100,
  );
  return direct && people === 1
    ? { ...direct, shareTotal: direct.portion, sharePeople: 1 }
    : direct;
}

/** Keep standard volume or mass choices when all four can be saved. Otherwise
 * derive the same four measured choices from the actual per-person serving
 * basis, subject to the same validation used by Save. No density is inferred. */
export function measuredMealFoodPresets(
  item: MealMenuItem,
  unit: ServingUnit,
  people: number | null,
): number[] {
  const valid = (value: string) =>
    calculateMealFoodAmount(item, { text: value, unit }, people) !== null;
  const standard = [100, 200, 300, 400];
  if (standard.every(value => valid(String(value)))) return standard;
  const measured = [0.5, 1, 1.5, 2]
    .map(servings =>
      displayMealFoodAmount(
        item,
        { text: String(servings * (people ?? 1)), unit: 'servings' },
        unit,
      ),
    )
    .filter(valid)
    .map(Number);
  return [...new Set(measured)];
}
