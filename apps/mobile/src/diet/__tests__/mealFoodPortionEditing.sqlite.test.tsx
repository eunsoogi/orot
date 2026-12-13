import {
  emptyMealNutrients,
  newMealFromPhotos,
  type MealEntry,
  type MealMenuItem,
} from '@orot/domain';
import { insertMeal, readMeal, runMigrations } from '@orot/storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { manualMenuItem } from '../mealEdits';
import { MealFoodEditor } from '../MealFoodEditor';
import { preparedPhoto } from '../testSupport/dietTestSupport';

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
      expect(onChanged).toHaveBeenCalled();
      const stored = await readMeal(connection.database, mealId);
      if (!stored) throw new Error('Missing saved meal');
      await view.rerender(editor(stored.meal));
      return stored.meal.menuItems[0];
    },
  };
}

const measuredPreview =
  '적용 중: 먹은 양 직접 입력 · 먹은 양 150 mL · 1.5인분 · 3 kcal';
const halfPreview = '적용 중: 인분으로 입력 · 저장할 양 0.5인분 · 1 kcal';
const measuredLabel = '먹은 양 (mL)';
const portionLabel = '인분 (0.1~20)';
const measure = () => screen.getByLabelText(measuredLabel);
const measureButton = () =>
  screen.getByRole('button', { name: '먹은 양 직접 입력' });
const portionButton = () =>
  screen.getByRole('button', { name: '인분으로 입력' });
const portion = () => screen.getByLabelText(portionLabel);
const halfButton = () => screen.getByRole('button', { name: '0.5인분' });
const shareButton = () => screen.getByRole('button', { name: '나눠 먹었어요' });

async function openAmount(label: string) {
  await fireEvent.press(screen.getByRole('button', { name: label }));
  await screen.findByRole('button', { name: '저장' });
}

test('switching portion methods shows and saves only the active quantity', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  expect(portion()).toHaveDisplayValue('1');
  expect(screen.queryByText('kr-food-2026-12-12')).toBeNull();
  expect(screen.queryByLabelText(measuredLabel)).toBeNull();
  await fireEvent.press(measureButton());
  expect(measureButton()).toBeSelected();
  expect(measure()).toHaveDisplayValue('');
  expect(measure()).toHaveProp('keyboardType', 'decimal-pad');
  await fireEvent.changeText(measure(), '150');
  expect(screen.getByText(measuredPreview)).toBeVisible();
  expect(
    screen.getByLabelText(
      '적용 중: 먹은 양 직접 입력 · 먹은 양 150 밀리리터 · 1.5인분 · 3킬로칼로리',
    ),
  ).toBeVisible();
  expect(screen.queryByLabelText(portionLabel)).toBeNull();
  expect(screen.queryByRole('button', { name: '0.5인분' })).toBeNull();

  await fireEvent.press(portionButton());
  await fireEvent.press(halfButton());
  expect(screen.getByText(halfPreview)).toBeVisible();
  expect(halfButton()).toBeSelected();
  expect(screen.queryByLabelText(measuredLabel)).toBeNull();

  await fireEvent.press(measureButton());
  expect(measure()).toHaveDisplayValue('150');
  expect(screen.getByText(measuredPreview)).toBeVisible();

  await fireEvent.press(shareButton());
  expect(shareButton()).toBeExpanded();
  expect(
    screen.getByText('적용 중: 나눠 먹었어요 · 저장할 양 0.5인분 · 1 kcal'),
  ).toBeVisible();
  expect(screen.queryByLabelText(measuredLabel)).toBeNull();
  expect(screen.queryByLabelText(portionLabel)).toBeNull();
  expect(screen.getByLabelText('사람 수')).toHaveProp(
    'keyboardType',
    'number-pad',
  );
  await fireEvent.press(shareButton());
  expect(shareButton()).toBeCollapsed();
  expect(screen.queryByLabelText('사람 수')).toBeNull();
  expect(screen.getByText(measuredPreview)).toBeVisible();

  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    nutritionSource: 'official_db',
    foodRef: tea.foodRef,
    sharePeople: null,
    shareTotal: null,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리');
  expect(portion()).toHaveDisplayValue('1.5');
  expect(
    screen.getByText('적용 중: 인분으로 입력 · 저장할 양 1.5인분 · 3 kcal'),
  ).toBeVisible();

  await fireEvent.press(measureButton());
  await fireEvent.changeText(measure(), '150');
  await fireEvent.press(portionButton());
  await fireEvent.press(halfButton());
  expect(screen.getByText(halfPreview)).toBeVisible();
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 0.5,
    sharePeople: null,
    shareTotal: null,
  });
  await openAmount('녹차 추출, 0.5인분, 1킬로칼로리');
  expect(screen.getByText(halfPreview)).toBeVisible();
});

test('reopening a saved shared calculation shows its saved inputs', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리');
  await fireEvent.press(shareButton());
  await fireEvent.changeText(screen.getByLabelText('전체 양 (인분)'), '3');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    sharePeople: 2,
    shareTotal: 3,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리');
  expect(shareButton()).toBeExpanded();
  expect(screen.getByLabelText('전체 양 (인분)')).toHaveDisplayValue('3');
  expect(screen.getByLabelText('사람 수')).toHaveDisplayValue('2');
  expect(
    screen.getByText('적용 중: 나눠 먹었어요 · 저장할 양 1.5인분 · 3 kcal'),
  ).toBeVisible();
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
  expect(screen.getByRole('header', { name: '수제 음료' })).toBeVisible();
  expect(screen.queryByText('먹은 양 직접 입력')).toBeNull();
  expect(portion()).toHaveDisplayValue('1');
});
test('returning from direct nutrition retains the search query and filter without a write', async () => {
  await seedEditor([]);
  await fireEvent.press(await screen.findByTestId('diet-meal-food-search'));
  await fireEvent.changeText(
    screen.getByTestId('diet-food-search-input'),
    '국수',
  );
  await fireEvent.press(screen.getByRole('button', { name: '내 음식' }));
  expect(screen.queryByTestId('diet-meal-menu-more')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '직접 입력' }));
  expect(screen.queryByTestId('diet-food-search-input')).not.toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
    '국수',
  );
  expect(screen.getByRole('button', { name: '내 음식' })).toBeSelected();
  expect((await readMeal(connection.database, mealId))?.meal.menuItems).toEqual(
    [],
  );
  await fireEvent.changeText(screen.getByTestId('diet-food-search-input'), '');
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue('');
});
