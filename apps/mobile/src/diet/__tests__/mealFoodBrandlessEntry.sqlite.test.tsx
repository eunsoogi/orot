import { emptyMealNutrients } from '@orot/domain';
import { listCustomFoods, readMeal, runMigrations } from '@orot/storage';
import { fireEvent, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openBundledNutritionReference } from '../../nutritionReference/openBundledNutritionReference';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { seedMealFoodPortionEditor } from '../testSupport/mealFoodPortionEditorFixture';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(),
}));

const publicFood = {
  name: '합성 카탈로그 음식',
  code: 'synthetic-food',
  dataVersion: 'synthetic',
  kind: 'raw',
  representativeName: null,
  category: null,
  manufacturer: null,
  sourceName: null,
  servingReference: null,
  foodWeight: null,
  nutrientBasis: '100 g',
  nutrients: emptyMealNutrients(),
  createdOn: null,
  match: 'exact',
} as const;
const publicSearch = jest.fn(async (query: string) =>
  query === '합성' ? [publicFood] : [],
);

test('brandless direct entry stays ahead of results and persists real unknowns through protected meal save', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const { database } = connection;
  await runMigrations(database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(openBundledNutritionReference).mockResolvedValue({
    dataVersion: 'synthetic',
    indexMode: 'none',
    readOrigin: async () => null,
    search: publicSearch,
  });
  try {
    const id = 'synthetic-brandless-meal';
    const editor = await seedMealFoodPortionEditor(database, id, []);
    await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
    const query = screen.getByTestId('diet-food-search-input');
    const direct = () => screen.getByRole('button', { name: '직접 입력' });
    expect(direct()).toBeVisible();

    await fireEvent.changeText(query, '합성');
    const result = await screen.findByText(publicFood.name);
    const alternatives = screen.getByTestId('diet-food-alternative-actions');
    const content = alternatives.parent;
    const listRow = result.parent?.parent;
    expect(content?.children).toContain(listRow);
    expect(content!.children.indexOf(alternatives)).toBeLessThan(
      content!.children.indexOf(listRow!),
    );
    await fireEvent.changeText(query, '합성 집밥');
    await screen.findByText('찾은 음식이 없어요.');
    await fireEvent.press(direct());
    const name = screen.getByLabelText('음식 이름');
    expect(name).toHaveDisplayValue('합성 집밥');
    await fireEvent.changeText(name, '   ');
    await fireEvent.press(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('alert')).toBeVisible();
    await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
    expect(await listCustomFoods(database)).toEqual([]);
    expect((await readMeal(database, id))?.meal.menuItems).toEqual([]);

    await fireEvent.press(direct());
    await fireEvent.press(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('button', { name: '2명' })).toBeSelected();
    await fireEvent.press(screen.getByRole('button', { name: '혼자' }));
    await fireEvent.press(screen.getByRole('button', { name: '0.5인분' }));
    const item = await editor.saveAndRefresh();
    expect(item).toMatchObject({
      name: '합성 집밥',
      portion: 0.5,
      sharePeople: null,
      shareTotal: null,
      servingAmount: null,
      servingUnit: null,
      nutrientsPerServing: emptyMealNutrients(),
      foodRef: { kind: 'custom_food' },
    });
    const foods = await listCustomFoods(database);
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({
      name: '합성 집밥',
      nutrients: emptyMealNutrients(),
    });

    await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
    await fireEvent.changeText(
      screen.getByTestId('diet-food-search-input'),
      '합성 집밥',
    );
    expect(await screen.findByText('합성 집밥', { exact: true })).toBeVisible();
  } finally {
    connection.close();
  }
});
