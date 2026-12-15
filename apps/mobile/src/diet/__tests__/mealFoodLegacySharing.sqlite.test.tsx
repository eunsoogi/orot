import { emptyMealNutrients } from '@orot/domain';
import { runMigrations } from '@orot/storage';
import { fireEvent, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { manualMenuItem } from '../mealEdits';
import {
  changeUnit,
  openAmount,
  personalAmount,
  portionLabel,
  seedMealFoodPortionEditor,
} from '../testSupport/mealFoodPortionEditorFixture';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(async () => {
  connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(connection.database);
});
afterEach(() => connection.close());

const food = {
  ...manualMenuItem('합성 음료'),
  nutritionSource: 'user_custom' as const,
  servingAmount: 100,
  servingUnit: 'ml' as const,
  servingLabel: '100 mL',
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 100 },
};

test.each([
  [1.5, 4, false, '1.5인분', 150],
  [1.5, 4, true, '150 mL', 150],
  [0.1, 0.15, true, '10 mL', 10],
] as const)(
  'unchanged saved share preserves portion %s, total %s (switch unit: %s)',
  async (portion, shareTotal, switchUnit, amount, calories) => {
    const previous = { ...food, portion, shareTotal, sharePeople: 2 };
    const editor = await seedMealFoodPortionEditor(
      connection.database,
      'meal',
      [previous],
    );
    await openAmount(`합성 음료, ${portion}인분, ${calories}킬로칼로리`);
    if (switchUnit) await changeUnit(1);

    personalAmount(amount);
    expect(
      screen.getByTestId('diet-food-portion-macro-energyKcal'),
    ).toHaveTextContent(`열량${calories} kcal`);
    const saved = await editor.saveAndRefresh();
    expect(saved).toEqual(previous);
    expect(saved?.enteredQuantity).toBeUndefined();
    await openAmount(`합성 음료, ${portion}인분, ${calories}킬로칼로리`);
    expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue(
      String(shareTotal),
    );
  },
);

test('a real share edit still validates each serving preset and saves the new split', async () => {
  const editor = await seedMealFoodPortionEditor(connection.database, 'meal', [
    {
      ...food,
      portion: 1.5,
      shareTotal: 4,
      sharePeople: 2,
    },
  ]);
  await openAmount('합성 음료, 1.5인분, 150킬로칼로리');
  await fireEvent.press(screen.getByRole('button', { name: '3명' }));
  expect(screen.getByRole('button', { name: '0.25인분' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '0.5인분' })).toBeEnabled();
  await fireEvent.changeText(screen.getByLabelText(portionLabel), '6');
  personalAmount('2인분');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 2,
    shareTotal: 6,
    sharePeople: 3,
    enteredQuantity: { unit: 'servings', value: 6 },
  });
});

test('an explicit measured edit after a legacy unit-only preview records the new amount', async () => {
  const editor = await seedMealFoodPortionEditor(connection.database, 'meal', [
    { ...food, portion: 1.5, shareTotal: 4, sharePeople: 2 },
  ]);
  await openAmount('합성 음료, 1.5인분, 150킬로칼로리');
  await changeUnit(1);
  expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('400');
  personalAmount('150 mL');
  await fireEvent.changeText(screen.getByLabelText(portionLabel), '600');
  personalAmount('300 mL');
  expect(await editor.saveAndRefresh()).toMatchObject({
    portion: 3,
    shareTotal: 6,
    sharePeople: 2,
    enteredQuantity: { unit: 'ml', value: 600 },
  });
});
