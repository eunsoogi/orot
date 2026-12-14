import {
  emptyMealNutrients,
  newMealFromPhotos,
  type MealEntry,
  type MealMenuItem,
} from '@orot/domain';
import { insertMeal, readMeal, runMigrations } from '@orot/storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { navigationText } from '../../i18n/navigation';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { manualMenuItem } from '../mealEdits';
import { MealFoodEditor } from '../MealFoodEditor';
import { preparedPhoto } from '../testSupport/dietTestSupport';

const mockBackSymbols = new Map<string, string>();
jest.mock('../../navigation/NavigationGlassSurface', () => {
  const actual = jest.requireActual('../../navigation/NavigationGlassSurface');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    NavigationGlassSurface: (props: {
      actions: { testID?: string; systemImageName: string }[];
    }) => {
      for (const action of props.actions)
        if (action.testID)
          mockBackSymbols.set(action.testID, action.systemImageName);
      return createElement(actual.NavigationGlassSurface, props);
    },
  };
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
const tea: MealMenuItem = {
  ...manualMenuItem('녹차 추출'),
  nutritionSource: 'official_db',
  foodRef: {
    kind: 'official_db',
    code: 'tea',
    dataVersion: 'kr-food-2026-12-12',
  },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml',
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 2 },
};
const mealId = 'meal';
let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(async () => {
  connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(connection.database);
});
afterEach(() => connection.close());
async function seedEditor(menuItems: readonly MealMenuItem[]) {
  const photo = preparedPhoto('a');
  const meal = {
    ...newMealFromPhotos(mealId, [photo], '2026-12-12T03:00:00.000Z'),
    menuItems: [...menuItems],
    partySize: 2,
  };
  await insertMeal(connection.database, meal, [{ ...photo, mealId, order: 0 }]);
  const onChanged = jest.fn();
  const editor = (current: MealEntry) => (
    <MealFoodEditor
      meal={current}
      disabled={false}
      onChanged={onChanged}
      onSave={jest.fn()}
    />
  );
  const view = await render(editor(meal));
  return {
    async saveAndRefresh() {
      await fireEvent.press(screen.getByRole('button', { name: '저장' }));
      expect(onChanged).toHaveBeenCalledTimes(1);
      const stored = await readMeal(connection.database, mealId);
      if (!stored) throw new Error('Missing saved meal');
      await view.rerender(editor(stored.meal));
      return stored.meal.menuItems[0];
    },
  };
}
const measuredPreview = 1.5;
const halfPreview = 0.5;
const measuredLabel = '먹은 양 (mL)';
const portionLabel = '인분 (0.1~20)';
const measure = () => screen.getByLabelText(measuredLabel);
const halfButton = () => screen.getByRole('button', { name: '0.5인분' });
const sharedTotal = () => screen.getByLabelText('전체 양 (인분)');
const sharedPeople = () => screen.getByLabelText('사람 수');
const personalAmount = (portion: number) =>
  expect(
    screen.getByTestId('diet-food-personal-amount', {
      includeHiddenElements: true,
    }),
  ).toHaveTextContent(`${portion}인분`);
async function openAmount(label: string) {
  await fireEvent.press(screen.getByRole('button', { name: label }));
  await screen.findByRole('button', { name: '저장' });
}
test('all applicable amount fields are present; only an edit changes the method and one value saves', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('1');
  expect(measure()).toHaveDisplayValue('100');
  expect(sharedTotal()).toHaveDisplayValue('1');
  expect(sharedPeople()).toHaveDisplayValue('2');
  expect(measure()).toHaveProp('keyboardType', 'decimal-pad');
  expect(sharedPeople()).toHaveProp('keyboardType', 'number-pad');
  expect(
    screen.queryByRole('button', { name: '먹은 양 직접 입력' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: '나눠 먹었어요' })).toBeNull();
  personalAmount(1);
  expect(screen.queryByText('kr-food-2026-12-12')).toBeNull();

  await fireEvent(measure(), 'focus');
  personalAmount(1);
  await fireEvent.changeText(measure(), '150');
  personalAmount(measuredPreview);
  expect(
    screen.getByLabelText(
      '적용 중: 먹은 양 직접 입력 · 먹은 양 150 밀리리터 · 1.5인분 · 3킬로칼로리',
    ),
  ).toBeVisible();
  await fireEvent.press(halfButton());
  personalAmount(halfPreview);
  expect(halfButton()).toBeSelected();
  expect(measure()).toHaveDisplayValue('150');
  await fireEvent.changeText(sharedTotal(), '3');
  await fireEvent.changeText(sharedPeople(), '3');
  personalAmount(1);
  expect(
    screen.getByLabelText(
      '적용 중: 나눠 먹었어요 · 저장할 양 1인분 · 2킬로칼로리',
    ),
  ).toBeVisible();
  await fireEvent.changeText(measure(), '125');
  personalAmount(1.25);
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.25,
    nutritionSource: 'official_db',
    foodRef: tea.foodRef,
    sharePeople: null,
    shareTotal: null,
  });
});
test('reopening a saved shared calculation shows its saved inputs', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await fireEvent.changeText(screen.getByLabelText('전체 양 (인분)'), '3');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    sharePeople: 2,
    shareTotal: 3,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리');
  expect(screen.getByLabelText('전체 양 (인분)')).toHaveDisplayValue('3');
  expect(screen.getByLabelText('사람 수')).toHaveDisplayValue('2');
  personalAmount(1.5);
});

test('meal food edit buttons name the individual portions and energy without sources', async () => {
  const zero = {
    ...tea,
    name: '물',
    nutrientsPerServing: { ...tea.nutrientsPerServing, energyKcal: 0 },
  };
  const missing = {
    ...manualMenuItem('수제 음료'),
    nutritionSource: 'user_custom' as const,
  };
  await seedEditor([
    { ...tea, portion: 1.5 },
    zero,
    missing,
    manualMenuItem('과일'),
  ]);
  expect(
    screen.getByRole('button', {
      name: '녹차 추출, 1.5인분, 3킬로칼로리',
    }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: '물, 1인분, 0킬로칼로리' }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: '수제 음료, 1인분, 영양 정보 없음',
    }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: '과일, 1인분, 영양 정보 없음',
    }),
  ).toBeVisible();
  expect(screen.queryByText('공공 DB')).toBeNull();
  expect(
    (await readMeal(connection.database, mealId))?.meal.menuItems[0]?.foodRef,
  ).toEqual(tea.foodRef);
  await openAmount('수제 음료, 1인분, 영양 정보 없음');
  expect(screen.queryByText('먹은 양 직접 입력')).toBeNull();
  expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('1');
  personalAmount(1);
});
test('returning from direct nutrition retains the search query and filter without a write', async () => {
  await seedEditor([]);
  await fireEvent.press(await screen.findByTestId('diet-meal-food-search'));
  await fireEvent.changeText(
    await screen.findByTestId('diet-food-search-input'),
    '국수',
  );
  await fireEvent.press(screen.getByRole('tab', { name: '내 음식' }));
  await fireEvent.press(screen.getByRole('button', { name: '직접 입력' }));
  expect(screen.queryByTestId('diet-food-search-input')).not.toBeVisible();
  await pressFoodBack('diet-food-editor-back');
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
    '국수',
  );
  expect(screen.getByRole('tab', { name: '내 음식' })).toBeSelected();
  expect((await readMeal(connection.database, mealId))?.meal.menuItems).toEqual(
    [],
  );
});
async function pressFoodBack(id: string) {
  expect(mockBackSymbols.get(id)).toBe('chevron.backward');
  await fireEvent.press(
    screen.getByRole('button', {
      name: navigationText.back.accessibilityLabel,
    }),
  );
}

test('search root and standalone editing both return to the meal using Back', async () => {
  await seedEditor([tea]);
  await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
  await pressFoodBack('diet-food-search-close');
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await pressFoodBack('diet-food-editor-back');
  expect(screen.getByTestId('diet-meal-food-search')).toBeVisible();
});
