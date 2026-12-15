import {
  emptyMealNutrients,
  mealNutritionTotals,
  newMealFromPhotos,
  type MealMenuItem,
} from '@orot/domain';
import { insertMeal, readMeal, runMigrations } from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  MealFoodEditorSheet,
  type MealFoodEditorPanel,
} from '../MealFoodEditorSheet';
import { saveMealFood, type MealFoodDestination } from '../localMealFoodWrites';
import {
  displayedMealPartySize,
  manualMenuItem,
  setPartySize,
} from '../mealEdits';
import { changeUnit } from '../testSupport/mealFoodPortionEditorFixture';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const now = '2026-12-12T03:00:00.000Z';
const drink = {
  ...manualMenuItem('합성 음료'),
  nutritionSource: 'user_custom' as const,
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 100 },
};

test('explicit meal default and menu maximum stay independent across order and removal', () => {
  const meal = setPartySize(
    newMealFromPhotos('meal', [preparedPhoto('a')], now),
    4,
    now,
  );
  const two = { ...drink, portion: 2, sharePeople: 2, shareTotal: 4 };
  const three = { ...drink, portion: 1, sharePeople: 3, shareTotal: 3 };
  expect(displayedMealPartySize(meal)).toBe(4);
  expect(displayedMealPartySize({ ...meal, menuItems: [two, three] })).toBe(3);
  expect(displayedMealPartySize({ ...meal, menuItems: [three, two] })).toBe(3);
  expect(displayedMealPartySize({ ...meal, menuItems: [two] })).toBe(2);
  expect(displayedMealPartySize({ ...meal, menuItems: [drink] })).toBe(4);
  expect(
    displayedMealPartySize({ ...meal, partySize: null, menuItems: [two] }),
  ).toBe(2);
});

test('new menus seed only the explicit default and save one share; cancelling does not mutate an older menu', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const photo = preparedPhoto('a');
  const old = {
    ...drink,
    name: '합성 이전 음료',
    portion: 2,
    sharePeople: 2,
    shareTotal: 4,
  };
  const meal = {
    ...newMealFromPhotos('meal', [photo], now),
    partySize: 3,
    menuItems: [old],
  };
  try {
    await runMigrations(connection.database);
    await insertMeal(connection.database, meal, [
      { ...photo, mealId: meal.id, order: 0 },
    ]);
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(connection.database);
    const persist = jest.fn(
      (item: MealMenuItem, destination: MealFoodDestination) =>
        saveMealFood(meal.id, item, destination),
    );
    const editor = (panel: MealFoodEditorPanel) => (
      <MealFoodEditorSheet
        panel={panel}
        partySize={meal.partySize}
        error={null}
        saving={false}
        manage={jest.fn()}
        persist={persist}
        show={jest.fn()}
        editNutrition={jest.fn()}
      />
    );
    const editing = await render(
      editor({
        kind: 'amount',
        item: old,
        destination: { index: 0, previous: old },
      }),
    );
    expect(screen.getByRole('button', { name: '2명' })).toBeSelected();
    await fireEvent.press(screen.getByRole('button', { name: '혼자' }));
    await editing.unmount();
    expect(persist).not.toHaveBeenCalled();
    const create = await render(
      editor({ kind: 'amount', item: drink, destination: null }),
    );
    expect(screen.getByRole('button', { name: '3명' })).toBeSelected();
    await changeUnit(1);
    await fireEvent.changeText(screen.getByLabelText('내가 먹은 양'), '600');
    await fireEvent.press(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    await persist.mock.results[0]?.value;
    const saved = (await readMeal(connection.database, meal.id))!.meal;
    expect(saved.partySize).toBe(3);
    expect(saved.menuItems).toEqual([
      old,
      {
        ...drink,
        sharePeople: 3,
        shareTotal: 6,
        portion: 2,
        enteredQuantity: { unit: 'ml', value: 600 },
      },
    ]);
    expect(mealNutritionTotals(saved.menuItems)?.energyKcal.value).toBe(400);
    await create.unmount();
  } finally {
    connection.close();
  }
});

test.each([
  [null, '3명', 3],
  ['unit-only', '3명', 3],
  ['혼자', '혼자', null],
  ['2명', '2명', 2],
] as const)(
  'a late meal default only seeds an untouched new menu (%s)',
  async (explicit, selected, sharePeople) => {
    const persist = jest.fn();
    const panel = { kind: 'amount', item: drink, destination: null } as const;
    const editor = (partySize: number | null) => (
      <MealFoodEditorSheet
        panel={panel}
        partySize={partySize}
        error={null}
        saving={false}
        manage={jest.fn()}
        persist={persist}
        show={jest.fn()}
        editNutrition={jest.fn()}
      />
    );
    const view = await render(editor(null));
    if (explicit === 'unit-only') {
      await changeUnit(1);
      expect(screen.getByLabelText('내가 먹은 양')).toHaveProp('value', '100');
    } else if (explicit) {
      await fireEvent.press(screen.getByRole('button', { name: explicit }));
    }
    await view.rerender(editor(3));
    expect(screen.getByRole('button', { name: selected })).toBeSelected();
    await view.rerender(editor(4));
    expect(screen.getByRole('button', { name: selected })).toBeSelected();
    expect(persist).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '저장' }));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0]?.[0]).toMatchObject({
      sharePeople,
      shareTotal: sharePeople === null ? null : 1,
      portion: sharePeople === 3 ? 0.33 : sharePeople === 2 ? 0.5 : 1,
    });
    await view.unmount();
  },
);
