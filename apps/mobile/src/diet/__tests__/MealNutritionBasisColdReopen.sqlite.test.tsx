import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { emptyMealNutrients, type CustomFood } from '@orot/domain';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { t } from '../../i18n';
import { openBundledNutritionReference } from '../../nutritionReference/openBundledNutritionReference';
import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';
import {
  item,
  mountMeal,
  openCompactMealNutritionSnapshot,
} from '../testSupport/mealDetailFoodRailFixture';
import {
  mealFoodEnergyLabel,
  mealFoodPortionLabel,
  mealFoodUnitLabel,
} from '../mealFoodDisplay';

jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(),
}));

const form = () => within(screen.getByTestId('diet-food-nutrition-form'));
const save = () => screen.getByRole('button', { name: t('diet.food.save') });
const amountLabel = t('diet.food.amountSection');

const stored: CustomFood = {
  id: 'synthetic-cold-custom-food',
  name: '합성 기준식품',
  source: 'user_custom',
  servingLabel: '옛 분량 이름',
  servingUnit: null,
  servingAmount: null,
  nutrients: { ...emptyMealNutrients(), sugarsG: 0 },
  createdAt: '2026-12-11T03:00:00.000Z',
  updatedAt: '2026-12-11T03:00:00.000Z',
  lastUsedAt: null,
  estimatedBy: null,
};

test.each([
  ['ml', null, 40, 0.5],
  ['g', null, 40, 0.5],
  ['ml', 2, 20, 0.25],
] as const)(
  'cold nested %s basis edit with shared count %s preserves quantity and actual totals',
  async (unit, people, expectedEnergy, expectedPortion) =>
    withReopenableDatabase(async disk => {
      const labelUnit = mealFoodUnitLabel(unit);
      const initial = {
        ...item,
        servingLabel: '100 ' + labelUnit,
        servingUnit: unit,
        enteredQuantity: { value: 100, unit },
        ...(people && { sharePeople: people, shareTotal: 1, portion: 0.5 }),
      };
      let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
      try {
        f = await mountMeal(stored, { database: disk.database, item: initial });
        await openCompactMealNutritionSnapshot();
        const group = form();
        const basis = group.getByLabelText(amountLabel);
        expect(
          within(
            group.getByTestId('diet-food-snapshot-amount-pill'),
          ).getByLabelText(amountLabel),
        ).toBe(basis);
        expect(basis).toHaveDisplayValue('100');
        expect(group.getByTestId('diet-food-snapshot-unit-select')).toHaveProp(
          'accessibilityValue',
          { text: labelUnit },
        );
        expect(group.queryByLabelText('기준량')).toBeNull();
        expect(group.queryByText('100 ' + labelUnit)).toBeNull();
        await fireEvent.changeText(basis, '200');
        await fireEvent.changeText(group.getByLabelText('열량 (kcal)'), '80');
        await fireEvent.changeText(group.getByLabelText('나트륨 (mg)'), '0');
        expect(await f.item()).toMatchObject(initial);
        await fireEvent.press(save());
        await waitFor(async () =>
          expect((await f?.item())?.servingAmount).toBe(200),
        );
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        const cold = await f.item();
        expect(cold).toMatchObject({
          enteredQuantity: { value: 100, unit },
          servingAmount: 200,
          servingLabel: '200 ' + labelUnit,
          servingUnit: unit,
          nutrientsPerServing: { energyKcal: 80, sodiumMg: 0, proteinG: null },
        });
        expect(await f.custom(stored.id)).toMatchObject(stored);
        await openCompactMealNutritionSnapshot();
        expect(form().getByLabelText(amountLabel)).toHaveDisplayValue('200');
        expect(form().getByLabelText('열량 (kcal)')).toHaveDisplayValue('80');
        expect(form().getByLabelText('나트륨 (mg)')).toHaveDisplayValue('0');
        expect(form().getByLabelText('단백질 (g)')).toHaveDisplayValue('');
        if (!cold) throw Error('Expected cold menu item');
        expect(mealFoodPortionLabel(cold)).toBe(
          (people ? '50 ' : '100 ') + labelUnit,
        );
        expect(mealFoodEnergyLabel(cold)).toBe(expectedEnergy + ' kcal');
        expect(cold.portion).toBe(expectedPortion);
        expect(cold.sharePeople).toBe(people);
        expect(cold.shareTotal).toBe(people ? 0.5 : null);
      } finally {
        await f?.close();
      }
    }),
);

test('cold custom editor preserves legacy and reopens typed mL, g and servings without touching meal', async () =>
  withReopenableDatabase(async disk => {
    jest.mocked(openBundledNutritionReference).mockResolvedValue({
      dataVersion: 'synthetic',
      indexMode: 'none',
      readOrigin: async () => null,
      search: async () => [],
    });
    let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
    async function open() {
      const launch = screen.queryByTestId('diet-meal-food-search');
      if (!screen.queryByPlaceholderText(t('diet.food.query')) && launch)
        await fireEvent.press(launch);
      await fireEvent.changeText(
        screen.getByPlaceholderText(t('diet.food.query')),
        stored.name,
      );
      await fireEvent.press(
        await screen.findByRole('button', { name: t('diet.food.editCustom') }),
      );
      await screen.findByTestId('diet-food-nutrition-form');
    }
    try {
      f = await mountMeal(stored, { database: disk.database });
      await open();
      expect(
        form().getByTestId('diet-food-nutrition-basis-label'),
      ).toHaveTextContent(stored.servingLabel);
      expect(
        within(form().getByTestId('diet-food-amount-pill')).getByLabelText(
          '기준량',
        ),
      ).toHaveDisplayValue('');
      await fireEvent.changeText(form().getByLabelText('열량 (kcal)'), '9');
      await fireEvent.press(save());
      expect(await f.custom(stored.id)).toMatchObject({
        ...stored,
        updatedAt: expect.any(String),
        nutrients: { energyKcal: 9, sugarsG: 0 },
      });
      for (const [index, text, servingLabel, servingAmount, servingUnit] of [
        [2, '125.5', '125.5 mL', 125.5, 'ml'],
        [1, '75.25', '75.25 g', 75.25, 'g'],
        [0, '2.5', '2.5인분', null, null],
      ] as const) {
        await open();
        await changeUnit(index);
        await fireEvent.changeText(form().getByLabelText('기준량'), text);
        await fireEvent.press(save());
        await waitFor(async () =>
          expect(await f?.custom(stored.id)).toMatchObject({
            servingLabel,
            servingAmount,
            servingUnit,
            nutrients: { energyKcal: 9, sugarsG: 0, proteinG: null },
          }),
        );
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        await open();
        expect(form().getByLabelText('기준량')).toHaveDisplayValue(text);
        expect(
          form().getByTestId('diet-food-nutrition-basis-label'),
        ).toHaveTextContent(servingLabel);
        expect(await f.item()).toMatchObject(item);
        await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
      }
    } finally {
      await f?.close();
    }
  }));

test('an unrepresentable same-dimension basis warns without rewriting the measured meal', async () => {
  const f = await mountMeal();
  try {
    await openCompactMealNutritionSnapshot();
    await fireEvent.changeText(form().getByLabelText(amountLabel), '100000');
    await fireEvent.press(save());
    expect(await form().findByRole('alert')).toHaveTextContent(
      t('diet.food.invalid'),
    );
    expect(await f.item()).toMatchObject(item);
    expect(form().getByLabelText(amountLabel)).toHaveDisplayValue('100000');
  } finally {
    await f.close();
  }
});
