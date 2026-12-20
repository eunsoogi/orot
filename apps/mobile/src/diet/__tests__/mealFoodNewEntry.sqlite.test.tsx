import { appRadii } from '../../layout/appRadii';
import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { eatenNutrientValue } from '@orot/domain';
import { listCustomFoods, readMeal, runMigrations } from '@orot/storage';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../../i18n';
import { openBundledNutritionReference } from '../../nutritionReference/openBundledNutritionReference';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { initialMealFoodAmount } from '../mealFoodPortion';
import { seedMealFoodPortionEditor } from '../testSupport/mealFoodPortionEditorFixture';
import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';

jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(),
}));

const mealId = 'synthetic-meal-manual-food';

async function openForm() {
  const connection = openSqliteTestDatabase(':memory:');
  const { database } = connection;
  await runMigrations(database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(openBundledNutritionReference).mockResolvedValue({
    dataVersion: 'synthetic',
    indexMode: 'none',
    readOrigin: async () => null,
    search: async () => [],
  });
  const editor = await seedMealFoodPortionEditor(database, mealId, []);
  await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
  await fireEvent.press(await screen.findByTestId('diet-food-search-direct'));
  const form = screen.getByTestId('diet-new-food-form');
  await fireEvent.changeText(
    within(form).getByLabelText('음식 이름'),
    '합성 음식',
  );
  return { connection, database, editor, form };
}

test.each([
  [2, '350', 'ml', '350 mL', false],
  [2, '350', 'ml', '350 mL', true],
  [1, '100', 'g', '100 g', false],
  [1, '100', 'g', '100 g', true],
  [0, '2', 'servings', '1인분', false],
  [0, '2', 'servings', '1인분', true],
] as const)(
  'saves the exact amount for unit index %s, amount %s %s and catalog option %s %s',
  async (index, value, unit, label, keep) => {
    const { connection, database, editor, form } = await openForm();
    try {
      expect(within(form).getByTestId('diet-food-entry-name-pill')).toHaveStyle(
        {
          borderRadius: appRadii.full,
        },
      );
      expect(within(form).getByTestId('diet-food-amount-pill')).toHaveStyle({
        borderRadius: appRadii.full,
      });
      expect(within(form).getByLabelText('열량 (kcal)').parent).toHaveStyle({
        borderRadius: appRadii.full,
      });
      expect(within(form).getByLabelText('열량 (kcal)')).toHaveProp(
        'keyboardType',
        'decimal-pad',
      );
      expect(within(form).queryByLabelText('기준량 이름')).toBeNull();
      expect(within(form).queryByText(/더 보기|접기/u)).toBeNull();
      expect(within(form).getByLabelText('포화지방산 (g)')).toBeVisible();
      expect(
        within(form).getAllByRole('button', { name: '저장' }),
      ).toHaveLength(1);
      expect(within(form).getByRole('button', { name: '2명' })).toBeSelected();
      const options = within(form).getByTestId('diet-new-food-save-group');
      expect(
        within(options).getByRole('button', { name: '저장' }),
      ).toBeVisible();
      await fireEvent.press(within(form).getByRole('button', { name: '혼자' }));
      if (index) await changeUnit(index);
      await fireEvent.changeText(within(form).getByLabelText('기준량'), value);
      await fireEvent.changeText(
        within(form).getByLabelText('열량 (kcal)'),
        '24',
      );
      await fireEvent.changeText(within(form).getByLabelText('당류 (g)'), '0');
      await fireEvent.press(
        within(options).getByRole('button', {
          name: keep ? '내 음식에도 저장' : '이번 식사에만 넣기',
        }),
      );
      const item = await editor.saveAndRefresh();
      expect(item).toMatchObject({
        enteredQuantity: { unit, value: Number(value) },
        servingLabel: label,
        servingUnit: unit === 'servings' ? null : unit,
        servingAmount: unit === 'servings' ? null : Number(value),
        nutrientsPerServing: { sugarsG: 0, proteinG: null },
      });
      expect(initialMealFoodAmount(item!)).toEqual({ text: value, unit });
      expect(eatenNutrientValue(item!, 'energyKcal')).toBe(24);
      const saved = await listCustomFoods(database);
      if (keep) {
        expect(saved).toHaveLength(1);
        expect(item?.foodRef).toEqual({
          kind: 'custom_food',
          id: saved[0]?.id,
        });
        expect(saved[0]).toMatchObject({
          servingLabel: label,
          nutrients: {
            energyKcal: unit === 'servings' ? 12 : 24,
            sugarsG: 0,
            proteinG: null,
          },
        });
      } else {
        expect(saved).toEqual([]);
        expect(item?.foodRef).toBeNull();
      }
    } finally {
      connection.close();
    }
  },
);

test('invalid amount and unrepresentable serving nutrition do not write', async () => {
  const { connection, database, form } = await openForm();
  try {
    const basis = within(form).getByLabelText('기준량');
    const save = within(form).getByRole('button', { name: '저장' });
    await fireEvent.changeText(basis, '0');
    await fireEvent.press(save);
    expect(within(form).getByRole('alert')).toHaveTextContent(
      t('diet.food.invalid'),
    );
    expect((await readMeal(database, mealId))?.meal.menuItems).toEqual([]);
    expect(await listCustomFoods(database)).toEqual([]);
    await fireEvent.changeText(basis, '2');
    await fireEvent.changeText(within(form).getByLabelText('당류 (g)'), '0.01');
    await fireEvent.press(save);
    expect(within(form).getByRole('alert')).toHaveTextContent(
      t('diet.food.nutritionBasisPrecision', {
        nutrient: t('diet.nutrition.sugarsG'),
      }),
    );
    expect((await readMeal(database, mealId))?.meal.menuItems).toEqual([]);
    expect(await listCustomFoods(database)).toEqual([]);
  } finally {
    connection.close();
  }
});

test('a stale form cannot create a catalog food after the meal is removed', async () => {
  const { connection, database, form } = await openForm();
  try {
    await database.execute('DELETE FROM meal_entries WHERE id = ?', [mealId]);
    await fireEvent.press(within(form).getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(await listCustomFoods(database)).toEqual([]);
  } finally {
    connection.close();
  }
});
