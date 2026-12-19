import { emptyMealNutrients, mealNutritionTotals } from '@orot/domain';
import { manualMenuItem } from '../mealEdits';
import { linkMealFoodSnapshot } from '../mealFoodSnapshot';

const tracked = {
  ...manualMenuItem('검증 음료'),
  nameSource: 'ai' as const,
  portion: 0.65,
  enteredQuantity: { value: 65, unit: 'ml' as const },
};
const selected = {
  ...manualMenuItem('같은 검증 음료'),
  foodRef: { kind: 'custom_food' as const, id: 'selected-personal' },
  nutritionSource: 'user_custom' as const,
  servingLabel: '90 mL',
  servingAmount: 90,
  servingUnit: 'ml' as const,
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 5, fiberG: 0 },
};

test('calculates against the selected serving while keeping the literal recorded volume', () => {
  const next = linkMealFoodSnapshot(tracked, selected);
  expect(next).toMatchObject({
    enteredQuantity: tracked.enteredQuantity,
    foodRef: selected.foodRef,
    servingAmount: 90,
    portion: 0.72,
    nutrientsPerServing: selected.nutrientsPerServing,
  });
  expect(mealNutritionTotals([next!])?.energyKcal.value).toBe(3.6);
});
test('does not invent cross-dimensional equivalence or reinterpret a contradictory share', () => {
  expect(
    linkMealFoodSnapshot(tracked, { ...selected, servingUnit: 'g' }),
  ).toBeNull();
  expect(
    linkMealFoodSnapshot(
      { ...tracked, sharePeople: 2, shareTotal: 4 },
      selected,
    ),
  ).toBeNull();
  expect(
    linkMealFoodSnapshot({ ...tracked, enteredQuantity: undefined }, selected)
      ?.portion,
  ).toBe(0.65);
});
