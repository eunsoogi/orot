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
const portionLabel = '내가 먹은 양';
const measure = () => screen.getByLabelText(portionLabel);
const halfButton = () => screen.getByRole('button', { name: '0.5인분' });
const sharedTotal = () => screen.getByLabelText('나눌 전체 양');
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
test('one amount stays equivalent across units and invalid edits do not restore old values', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  expect(measure()).toHaveDisplayValue('1');
  expect(screen.queryByLabelText('나눌 전체 양')).toBeNull();
  expect(sharedPeople()).toHaveProp('keyboardType', 'number-pad');
  expect(sharedPeople()).toHaveDisplayValue('1');
  expect(screen.queryByRole('button', { name: '나눠 먹었어요' })).toBeNull();
  const unit = (name: string) => screen.getByRole('radio', { name });
  expect(screen.queryByRole('radio', { name: 'g' })).toBeNull();

  await fireEvent.press(unit('mL'));
  expect(measure()).toHaveDisplayValue('100');
  await fireEvent(measure(), 'focus');
  personalAmount(1);
  await fireEvent.changeText(measure(), '150');
  personalAmount(1.5);
  await fireEvent.press(unit('인분'));
  expect(measure()).toHaveDisplayValue('1.5');
  await fireEvent.changeText(measure(), 'not numeric');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByRole('alert')).toBeVisible();
  expect(
    (await readMeal(connection.database, mealId))?.meal.menuItems[0]?.portion,
  ).toBe(1);

  await fireEvent.press(halfButton());
  personalAmount(0.5);
  await fireEvent.press(unit('mL'));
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
test('sharing divides the same measured amount and reopens canonical serving inputs', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await fireEvent.press(screen.getByRole('radio', { name: 'mL' }));
  await fireEvent.changeText(measure(), '300');
  await fireEvent.changeText(sharedPeople(), '');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: '2명' }));
  expect(sharedTotal()).toHaveDisplayValue('300');
  expect(screen.queryByLabelText(portionLabel)).toBeNull();
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    sharePeople: 2,
    shareTotal: 3,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리');
  expect(sharedTotal()).toHaveDisplayValue('3');
  expect(sharedPeople()).toHaveDisplayValue('2');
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
