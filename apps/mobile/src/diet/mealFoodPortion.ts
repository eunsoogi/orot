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
