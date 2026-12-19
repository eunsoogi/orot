import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { emptyMealNutrients } from '@orot/domain';
import { readMeal, updateMeal } from '@orot/storage';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { manualMenuItem } from '../mealEdits';
import {
  candidate,
  connection,
  id,
  mockNutritionLinkSearch,
  openLink,
  registerNutritionLinkFixture,
  roll,
  rows,
} from '../testSupport/mealNutritionLinkModalFixture';
import { seedMealFoodPortionEditor } from '../testSupport/mealFoodPortionEditorFixture';

registerNutritionLinkFixture();

test('explicit catalog choice links only the selected AI row with the exact saved sharing, even when the meal is full', async () => {
  const others = Array.from({ length: 11 }, (_, index) =>
    manualMenuItem('기존 ' + index),
  );
  const missing = candidate('not-linkable', 550, 'g');
  mockNutritionLinkSearch.mockResolvedValue([
    ...rows.slice(0, -1),
    ...Array.from({ length: 12 }, (_, index) =>
      candidate('earlier-' + index, 100 + index, 'g'),
    ),
    rows[rows.length - 1]!,
    {
      ...missing,
      food: { ...missing.food, nutrients: emptyMealNutrients() },
    },
  ]);
  await seedMealFoodPortionEditor(connection.database, id, [roll, ...others]);
  expect(screen.queryByTestId('diet-meal-menu-link-food-1')).toBeNull();
  const result = await openLink();
  const viewport = screen.getByTestId('diet-food-search-screen');
  expect(viewport).toHaveProp('automaticallyAdjustKeyboardInsets', true);
  expect(viewport).toHaveProp('keyboardShouldPersistTaps', 'handled');
  expect(within(viewport).queryByText('550 g')).toBeNull();
  const massResult = await screen.findByRole('button', {
    name: '김밥, 230 g, 69킬로칼로리',
  });
  expect(within(massResult).getByText('230 g')).toBeVisible();
  expect(within(massResult).getByText('69 kcal')).toBeVisible();
  expect((await readMeal(connection.database, id))?.meal.menuItems[0]).toEqual(
    roll,
  );
  await fireEvent.press(result);
  await waitFor(() =>
    expect(screen.queryByTestId('diet-food-search-input')).toBeNull(),
  );
  const items = (await readMeal(connection.database, id))!.meal.menuItems;
  expect(items.slice(1)).toEqual(others);
  expect(items[0]).toMatchObject({
    name: roll.name,
    nameSource: 'ai',
    portion: 0.5,
    sharePeople: 3,
    shareTotal: 1.5,
    servingAmount: 330,
    servingUnit: 'ml',
    nutritionSource: 'official_db',
    foodRef: { kind: 'official_db', code: 'volume' },
    nutrientsPerServing: { energyKcal: 99, sodiumMg: null },
  });
});

test('catalog selection cannot overwrite a row edited while search was open', async () => {
  mockNutritionLinkSearch.mockResolvedValue(rows);
  await seedMealFoodPortionEditor(connection.database, id, [roll]);
  const result = await openLink();
  const { meal } = (await readMeal(connection.database, id))!;
  const revised = {
    ...roll,
    name: '직접 고친 이름',
    nameSource: 'manual' as const,
  };
  await updateMeal(connection.database, { ...meal, menuItems: [revised] });
  await fireEvent.press(result);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual([
    revised,
  ]);
});
