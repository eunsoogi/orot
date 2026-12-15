import { MEAL_LIMITS, type MealEntry, type MealMenuItem } from '@orot/domain';

type Portion = Pick<MealMenuItem, 'portion' | 'sharePeople' | 'shareTotal'>;
type EnteredQuantity = NonNullable<MealMenuItem['enteredQuantity']>;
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

/** Start with the user's explicit total and unit, never infer it for legacy rows. */
export function initialMealFoodAmount(item: MealMenuItem): MealFoodAmountDraft {
  const stored = item.enteredQuantity;
  return stored
    ? { text: String(stored.value), unit: stored.unit }
    : {
        text: String(
          item.sharePeople && item.sharePeople > 1
            ? (item.shareTotal ?? item.portion)
            : item.portion,
        ),
        unit: 'servings',
      };
}

/** After editing the food basis, keep a recorded mass/volume read-only until
 * the user selects a new supported unit. Do not convert between dimensions. */
export function startSupportedMealFoodUnit(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  unit: MealFoodAmountUnit,
): MealFoodAmountDraft | undefined {
  if (mealFoodAmountUnits(item).includes(draft.unit) || unit === draft.unit)
    return;
  if (unit !== 'servings') return { text: '', unit };
  return initialMealFoodAmount({ ...item, enteredQuantity: undefined });
}

/** A unit change saves the exact equivalent, not the rounded input display. */
function quantityInUnit(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  unit: MealFoodAmountUnit,
) {
  if (draft.unit === unit) return positiveDecimal(draft.text);
  const servings = asServings(item, draft);
  if (servings === null || !mealFoodAmountUnits(item).includes(unit))
    return null;
  const value = unit === 'servings' ? servings : servings * item.servingAmount!;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function displayMealFoodAmount(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  unit: MealFoodAmountUnit,
) {
  if (draft.unit === unit) return draft.text;
  const equivalent = quantityInUnit(item, draft, unit);
  return equivalent === null ? '' : String(Number(equivalent.toPrecision(8)));
}

export function calculateMealFoodAmount(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  people: number | null,
) {
  const quantity = asServings(item, draft);
  if (quantity === null) return null;
  if (people !== null)
    return people >= 2 ? sharedMealPortion(quantity, people) : null;
  return draft.unit === 'servings'
    ? directMealPortion(quantity)
    : directMealPortion(Math.round(quantity * 100) / 100);
}

/** A historical personal amount can differ from the amount the group shared. */
export function hasLegacyMealShareMismatch(item: MealMenuItem): boolean {
  return (
    item.sharePeople !== null &&
    item.sharePeople > 1 &&
    item.shareTotal !== null &&
    Math.abs(
      Math.round((item.shareTotal / item.sharePeople) * 100) / 100 -
        item.portion,
    ) >= 1e-6
  );
}

/** Preserve untouched storage; only a real amount edit or unit choice adds metadata. */
export function selectMealFoodAmount(
  item: MealMenuItem,
  draft: MealFoodAmountDraft,
  unit: MealFoodAmountUnit,
  people: number | null,
  edited: boolean,
): MealMenuItem | null {
  const selected = unit !== (item.enteredQuantity?.unit ?? 'servings');
  // Choosing another unit from an exact physical amount deliberately applies
  // the current same-dimension serving basis. Merely reopening preserves the old tuple.
  const rebaseMeasured =
    selected &&
    !hasLegacyMealShareMismatch(item) &&
    item.enteredQuantity !== undefined &&
    item.enteredQuantity.unit !== 'servings' &&
    item.enteredQuantity.unit === item.servingUnit;
  const recalculate =
    edited || rebaseMeasured || (item.sharePeople === null && people !== null);
  const next = recalculate
    ? calculateMealFoodAmount(item, draft, people)
    : item;
  if (!next) return null;
  if (!edited && !selected) return { ...item, ...next };
  const value = quantityInUnit(item, draft, unit);
  if (value === null) return null;
  if (!edited && !item.enteredQuantity && hasLegacyMealShareMismatch(item))
    return item;
  const enteredQuantity: EnteredQuantity = { value, unit };
  return { ...item, ...next, enteredQuantity };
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
