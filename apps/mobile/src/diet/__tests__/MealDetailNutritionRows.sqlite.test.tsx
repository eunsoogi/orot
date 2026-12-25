import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { fireEvent, screen, within } from '@testing-library/react-native';
import {
  item,
  mountMeal,
  openCompactMealNutritionSnapshot,
  openPortion,
} from '../testSupport/mealDetailFoodRailFixture';
import { expectNutritionRows } from '../testSupport/nutritionRows';

let meal: Awaited<ReturnType<typeof mountMeal>>;
beforeEach(async () => {
  meal = await mountMeal();
  await screen.findByTestId('diet-nutrition-meal');
});
afterEach(() => meal.close());

test('the meal total draws calories first and then the five values', () => {
  expectNutritionRows('diet-meal-total-macro');
});

test('one menu in the editor draws calories first and then the five values', () => {
  expectNutritionRows('diet-detail-menu-nutrition-0');
});

test('the portion preview draws calories first and then the five values', async () => {
  await openPortion();
  expectNutritionRows('diet-food-portion-macro');
});

test('the own food form puts the calories field first and wraps the five others', async () => {
  await openCompactMealNutritionSnapshot();
  expectNutritionRows('diet-food-snapshot-macro', true);
});

test('the own food form saves every typed value under its own nutrient', async () => {
  await openCompactMealNutritionSnapshot();
  const form = within(screen.getByTestId('diet-food-nutrition-form'));
  for (const [label, text] of [
    ['열량 (kcal)', '321'],
    ['탄수화물 (g)', '12.5'],
    ['단백질 (g)', '0'],
    ['지방 (g)', '7'],
    ['당류 (g)', ''],
    ['나트륨 (mg)', '456'],
  ] as const)
    await fireEvent.changeText(form.getByLabelText(label), text);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  const saved = await meal.item();
  expect(saved).toMatchObject({
    name: item.name,
    servingLabel: '100 mL',
    servingAmount: 100,
    servingUnit: 'ml',
    enteredQuantity: item.enteredQuantity,
    portion: item.portion,
  });
  expect(saved!.nutrientsPerServing).toEqual({
    ...item.nutrientsPerServing,
    energyKcal: 321,
    carbohydrateG: 12.5,
    proteinG: 0,
    fatG: 7,
    sodiumMg: 456,
  });
});
