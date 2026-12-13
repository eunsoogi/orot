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
      onSources={jest.fn()}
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
const measure = () => screen.getByLabelText('먹은 양 (mL)');
const portion = () => screen.getByLabelText('인분 (0.1~20)');
const halfButton = () => screen.getByRole('button', { name: '0.5인분' });
const shareButton = () => screen.getByRole('button', { name: '나눠 먹었어요' });

async function openAmount(label: string) {
  await fireEvent.press(screen.getByRole('button', { name: label }));
  await screen.findByRole('button', { name: '저장' });
}

test('switching portion methods shows and saves only the active quantity', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리, 공공 DB');
  await fireEvent.changeText(measure(), '150');
  expect(screen.getByText(measuredPreview)).toBeVisible();
  expect(
    screen.getByLabelText(
      '적용 중: 먹은 양 직접 입력 · 먹은 양 150 밀리리터 · 1.5인분 · 3킬로칼로리',
    ),
  ).toBeVisible();
  expect(portion()).toHaveDisplayValue('');

  await fireEvent.press(halfButton());
  expect(screen.getByText(halfPreview)).toBeVisible();
  expect(halfButton()).toBeSelected();
  expect(measure()).toHaveDisplayValue('');

  await fireEvent.changeText(measure(), '150');
  expect(screen.getByText(measuredPreview)).toBeVisible();
  expect(halfButton()).not.toBeSelected();
  expect(portion()).toHaveDisplayValue('');

  await fireEvent.press(shareButton());
  expect(shareButton()).toBeExpanded();
  expect(
    screen.getByText('적용 중: 나눠 먹었어요 · 저장할 양 0.5인분 · 1 kcal'),
  ).toBeVisible();
  expect(measure()).toHaveDisplayValue('');
  await fireEvent.press(shareButton());
  expect(shareButton()).toBeCollapsed();
  expect(screen.queryByLabelText('사람 수')).toBeNull();
  expect(screen.getByText(measuredPreview)).toBeVisible();

  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    sharePeople: null,
    shareTotal: null,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리, 공공 DB');
  expect(portion()).toHaveDisplayValue('1.5');
  expect(
    screen.getByText('적용 중: 인분으로 입력 · 저장할 양 1.5인분 · 3 kcal'),
  ).toBeVisible();

  await fireEvent.changeText(measure(), '150');
  await fireEvent.press(halfButton());
  expect(screen.getByText(halfPreview)).toBeVisible();
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 0.5,
    sharePeople: null,
    shareTotal: null,
  });
  await openAmount('녹차 추출, 0.5인분, 1킬로칼로리, 공공 DB');
  expect(screen.getByText(halfPreview)).toBeVisible();
});

test('reopening a saved shared calculation shows its saved inputs', async () => {
  const editor = await seedEditor([tea]);
  await openAmount('녹차 추출, 1인분, 2킬로칼로리, 공공 DB');
  await fireEvent.press(shareButton());
  await fireEvent.changeText(screen.getByLabelText('전체 양 (인분)'), '3');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 1.5,
    sharePeople: 2,
    shareTotal: 3,
  });
  await openAmount('녹차 추출, 1.5인분, 3킬로칼로리, 공공 DB');
  expect(shareButton()).toBeExpanded();
  expect(screen.getByLabelText('전체 양 (인분)')).toHaveDisplayValue('3');
  expect(screen.getByLabelText('사람 수')).toHaveDisplayValue('2');
  expect(
    screen.getByText('적용 중: 나눠 먹었어요 · 저장할 양 1.5인분 · 3 kcal'),
  ).toBeVisible();
});

test('meal food edit buttons name the individual portions, energy and sources', async () => {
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
      name: '녹차 추출, 1.5인분, 3킬로칼로리, 공공 DB',
    }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: '물, 1인분, 0킬로칼로리, 공공 DB' }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: '수제 음료, 1인분, 영양 정보 없음, 직접 입력',
    }),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: '과일, 1인분, 영양 정보 없음, 출처 없음',
    }),
  ).toBeVisible();
  await openAmount('수제 음료, 1인분, 영양 정보 없음, 직접 입력');
  expect(screen.getByRole('header', { name: '수제 음료' })).toBeVisible();
});

test('returning from direct nutrition retains the search query and filter without a write', async () => {
  await seedEditor([]);
  await fireEvent.press(screen.getByTestId('diet-meal-menu-add'));
  await fireEvent.changeText(
    screen.getByTestId('diet-food-search-input'),
    '국수',
  );
  await fireEvent.press(screen.getByRole('button', { name: '내 음식' }));
  await fireEvent.press(screen.getByRole('button', { name: '직접 입력' }));
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
    '국수',
  );
  expect(screen.getByRole('button', { name: '내 음식' })).toBeSelected();
  expect((await readMeal(connection.database, mealId))?.meal.menuItems).toEqual(
    [],
  );
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-meal-menu-add'));
  expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue('');
});
