import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import {
  emptyMealNutrients,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import { readMeal, runMigrations } from '@orot/storage';
import { fireEvent, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { navigationText } from '../../i18n/navigation';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { manualMenuItem } from '../mealEdits';
import {
  changeUnit,
  expectMatchingRecordedAmount,
  expectPortionPillInput,
  openAmount,
  personalAmount,
  portionLabel,
  seedMealFoodPortionEditor,
} from '../testSupport/mealFoodPortionEditorFixture';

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
const transitions = installDisplayTransitions();
const measure = () => screen.getByLabelText(portionLabel);
const halfButton = () => screen.getByRole('button', { name: '0.5인분' });
const seedEditor = (menuItems: readonly MealMenuItem[]) =>
  seedMealFoodPortionEditor(connection.database, mealId, menuItems);

test('one amount stays equivalent across units and invalid edits do not restore old values', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  expectPortionPillInput(measure());
  expect(measure()).toHaveDisplayValue('1');
  expect(screen.queryByLabelText('사람 수')).toBeNull();
  expect(screen.getByRole('button', { name: '혼자' })).toBeSelected();
  await changeUnit(1);
  expect(measure()).toHaveDisplayValue('100');
  await fireEvent(measure(), 'focus');
  personalAmount('100 mL');
  await fireEvent.changeText(measure(), '150');
  await transitions(() => {
    expect(measure()).toHaveDisplayValue('150');
    personalAmount('150 mL');
  });
  await changeUnit(0);
  expect(measure()).toHaveDisplayValue('1.5');
  await fireEvent.changeText(measure(), 'not numeric');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByRole('alert')).toBeVisible();
  expect(
    (await readMeal(connection.database, mealId))?.meal.menuItems[0]?.portion,
  ).toBe(1);

  await fireEvent.press(halfButton());
  personalAmount('0.5인분');
  await changeUnit(1);
  expect(measure()).toHaveDisplayValue('50');
  await fireEvent.changeText(measure(), '125');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.25,
    nutritionSource: 'official_db',
    foodRef: tea.foodRef,
    sharePeople: null,
    shareTotal: null,
  });
});
test('sharing previews a half serving and saves the selected 200 mL', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await fireEvent.press(screen.getByRole('button', { name: '2명' }));
  expect(measure()).toHaveDisplayValue('1');
  personalAmount('0.5인분');
  await changeUnit(1);
  await fireEvent.changeText(measure(), '400');
  expect(measure()).toHaveDisplayValue('400');
  personalAmount('200 mL');
  expectMatchingRecordedAmount(measure());
  expect(
    screen.getByTestId('diet-food-portion-macro-energyKcal'),
  ).toHaveTextContent('열량4 kcal');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 2,
    sharePeople: 2,
    shareTotal: 4,
  });
  await openAmount('녹차 추출, 200 밀리리터, 4킬로칼로리');
  expect(measure()).toHaveDisplayValue('400');
  expect(screen.getByRole('button', { name: '2명' })).toBeSelected();
  personalAmount('200 mL');
});

test('a 299 mL serving basis preserves the exact shared amount after saving and reopening', async () => {
  const editor = await seedEditor([
    {
      ...tea,
      servingLabel: '299 mL',
      servingAmount: 299,
      nutrientsPerServing: { ...tea.nutrientsPerServing, energyKcal: 750 },
    },
  ]);
  await openAmount('녹차 추출, 1인분, 750킬로칼로리');
  await changeUnit(1);
  await fireEvent.changeText(measure(), '400');
  await fireEvent.press(screen.getByRole('button', { name: '2명' }));

  const expectMeasuredShare = () => {
    expect(measure()).toHaveDisplayValue('400');
    expect(
      screen.getByTestId('diet-food-personal-amount', {
        includeHiddenElements: true,
      }),
    ).toHaveTextContent(/^200 mL$/);
    expect(
      screen.getByTestId('diet-food-portion-macro-energyKcal'),
    ).toHaveTextContent(/^열량502 kcal$/);
  };
  expectMeasuredShare();
  const stored = await editor.saveAndRefresh();
  if (!stored) throw new Error('Missing stored menu item');
  expect(stored).toMatchObject({
    portion: 0.67,
    sharePeople: 2,
    shareTotal: 400 / 299,
  });
  expect(mealNutritionTotals([stored])?.energyKcal.value).toBe(501.67);
  await openAmount('녹차 추출, 200 밀리리터, 502킬로칼로리');
  expectMeasuredShare();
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
  personalAmount('1인분');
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
  await dismissFoodEditor('diet-food-editor-back', true);
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
    '국수',
  );
  expect(screen.getByRole('tab', { name: '내 음식' })).toBeSelected();
  expect((await readMeal(connection.database, mealId))?.meal.menuItems).toEqual(
    [],
  );
});
async function dismissFoodEditor(id: string, back = false) {
  const action = back ? navigationText.back : navigationText.close;
  expect(mockBackSymbols.get(id)).toBe(back ? 'chevron.backward' : 'xmark');
  await fireEvent.press(
    screen.getByRole('button', {
      name: action.accessibilityLabel,
    }),
  );
}

test('search root and standalone editing both return to the meal using Close', async () => {
  await seedEditor([tea]);
  await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
  await dismissFoodEditor('diet-food-search-close');
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await dismissFoodEditor('diet-food-editor-back');
  expect(screen.getByTestId('diet-meal-food-search')).toBeVisible();
});
