import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { emptyMealNutrients, type MealMenuItem } from '@orot/domain';
import { readMeal, runMigrations, updateMeal } from '@orot/storage';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { seedMealFoodPortionEditor } from '../testSupport/mealFoodPortionEditorFixture';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

const id = 'menu-linking';
let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(async () => {
  jest.mocked(searchLocalMealFoods).mockClear();
  connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(connection.database);
});
afterEach(() => connection.close());

function candidate(code: string, amount: number, unit: 'g' | 'ml') {
  return {
    kind: 'public' as const,
    food: nutritionReferenceFoodFromRow(
      {
        code,
        name: '김밥',
        kind: 0,
        tier: 0,
        serving_reference: String(amount) + unit,
        nutrient_basis: '100' + unit,
        energy_kcal: 3000,
      },
      'kr-food-2099-01-01',
    ),
  };
}
const roll: MealMenuItem = {
  ...manualMenuItem('김 밥'),
  nameSource: 'ai',
  portion: 0.5,
  sharePeople: 3,
  shareTotal: 1.5,
};
const rows = [
  candidate('mass', 230, 'g'),
  candidate('small-volume', 168.32, 'ml'),
  candidate('volume', 330, 'ml'),
];

async function openLink() {
  await fireEvent.press(
    await screen.findByTestId('diet-meal-menu-link-food-0'),
  );
  expect(
    await screen.findByTestId('diet-food-search-input'),
  ).toHaveDisplayValue('김 밥');
  expect(screen.queryByTestId('diet-food-search-direct')).toBeNull();
  await waitFor(() =>
    expect(searchLocalMealFoods).toHaveBeenCalledWith(
      '김 밥',
      'dish',
      expect.objectContaining({ aborted: false }),
    ),
  );
  const result = await screen.findByRole('button', {
    name: '김밥, 330 mL, 99킬로칼로리',
  });
  expect(within(result).getByText('330 mL')).toBeVisible();
  expect(within(result).getByText('99 kcal')).toBeVisible();
  return result;
}

test('explicit catalog choice links only the selected AI row with the exact saved sharing, even when the meal is full', async () => {
  const others = Array.from({ length: 11 }, (_, index) =>
    manualMenuItem('기존 ' + index),
  );
  const missing = candidate('not-linkable', 550, 'g');
  jest.mocked(searchLocalMealFoods).mockResolvedValue([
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
  jest.mocked(searchLocalMealFoods).mockResolvedValue(rows);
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
