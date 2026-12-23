import { newMealFromPhotos, type MealMenuItem } from '@orot/domain';
import { insertMeal, runMigrations } from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { MealFoodEditor } from '../MealFoodEditor';
import { preparedPhoto } from './dietTestSupport';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

export const mockNutritionLinkSearch = jest.mocked(searchLocalMealFoods);

export const id = 'menu-linking';
export let connection: ReturnType<typeof openSqliteTestDatabase>;
export function registerNutritionLinkFixture() {
  beforeEach(async () => {
    mockNutritionLinkSearch.mockClear();
    connection = openSqliteTestDatabase(':memory:');
    await runMigrations(connection.database);
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(connection.database);
  });
  afterEach(() => connection.close());
}

export function candidate(code: string, amount: number, unit: 'g' | 'ml') {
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
export const roll: MealMenuItem = {
  ...manualMenuItem('김 밥'),
  nameSource: 'ai',
  portion: 0.5,
  sharePeople: 3,
  shareTotal: 1.5,
};
export const rows = [
  candidate('mass', 230, 'g'),
  candidate('small-volume', 168.32, 'ml'),
  candidate('volume', 330, 'ml'),
];

export async function openLink() {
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
      'all',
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

export async function editor() {
  mockNutritionLinkSearch.mockResolvedValue(rows);
  const photo = preparedPhoto('a');
  const meal = {
    ...newMealFromPhotos(id, [photo], '2026-12-12T03:00:00.000Z'),
    menuItems: [roll],
  };
  await insertMeal(connection.database, meal, [
    { ...photo, mealId: id, order: 0 },
  ]);
  await render(
    <NavigationGeometryProvider>
      <MealFoodEditor
        meal={meal}
        disabled={false}
        onChanged={jest.fn()}
        onSave={jest.fn()}
      />
    </NavigationGeometryProvider>,
  );
}
export const sensor = { includeHiddenElements: true } as const;
export const compactDock = 'modal-direct-bottom-dock';
/** Both possible compact action surfaces are prohibited while a real rail owns the editor. */
export const hasCompactControls = () =>
  screen.queryByTestId(compactDock) !== null ||
  screen.queryByTestId('floating-modal-action-overlay') !== null;
export const geometry = (
  view: ReturnType<typeof screen.getByTestId>,
  value: object,
) => fireEvent(view, 'geometryChange', { nativeEvent: value });
export const sheet = () => screen.getByTestId('diet-food-search-sheet');
export const closeID = 'diet-food-search-close';
