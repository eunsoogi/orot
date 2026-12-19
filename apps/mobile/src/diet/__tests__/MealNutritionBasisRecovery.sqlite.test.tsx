import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { t } from '../../i18n';
import {
  mealFoodEnergyLabel,
  mealFoodPortionLabel,
  mealFoodUnitLabel,
} from '../mealFoodDisplay';
import {
  item,
  mountMeal,
  openCompactMealNutritionSnapshot,
} from '../testSupport/mealDetailFoodRailFixture';
import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';

type Unit = 'g' | 'ml';
const form = () => within(screen.getByTestId('diet-food-nutrition-form'));
const amount = () => form().getByLabelText(t('diet.food.amountSection'));
const energy = () => form().getByLabelText('열량 (kcal)');
const save = () =>
  fireEvent.press(screen.getByRole('button', { name: t('diet.food.save') }));
const chooseUnit = (unit: Unit) =>
  changeUnit(unit === 'g' ? 1 : 2, 'diet-food-snapshot-unit-select');
const unitLabel = (unit: Unit) => mealFoodUnitLabel(unit);
const expectInvalid = async () =>
  expect(await form().findByRole('alert')).toHaveTextContent(
    t('diet.food.invalid'),
  );

function oldAmount(
  enteredUnit: Unit,
  basisUnit: Unit,
  share?: 'coherent' | 'legacy',
) {
  return {
    ...item,
    servingAmount: 100,
    servingLabel: '100 ' + unitLabel(basisUnit),
    servingUnit: basisUnit,
    enteredQuantity: { value: 100, unit: enteredUnit },
    portion: share === 'coherent' ? 0.5 : 0.8,
    ...(share && { sharePeople: 2, shareTotal: 1 }),
  };
}

test.each([
  ['g', 'ml', undefined, '100 g', '40 kcal', 0.5],
  ['ml', 'g', undefined, '100 mL', '40 kcal', 0.5],
  ['g', 'ml', 'coherent', '50 g', '20 kcal', 0.25],
] as const)(
  'a newly entered %s basis restores the exact recorded measure after %s',
  async (enteredUnit, oldUnit, share, displayed, displayedEnergy, portion) =>
    withReopenableDatabase(async disk => {
      const old = oldAmount(enteredUnit, oldUnit, share);
      let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
      try {
        f = await mountMeal(undefined, { database: disk.database, item: old });
        await openCompactMealNutritionSnapshot();
        await chooseUnit(enteredUnit);
        await fireEvent.changeText(amount(), '200');
        await fireEvent.changeText(energy(), '80');
        await save();
        await waitFor(async () =>
          expect((await f?.item())?.portion).toBe(portion),
        );
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        const stored = await f.item();
        expect(stored).toMatchObject({
          enteredQuantity: old.enteredQuantity,
          servingUnit: enteredUnit,
          servingAmount: 200,
          portion,
          sharePeople: share ? 2 : null,
          shareTotal: share ? 0.5 : null,
          nutrientsPerServing: { energyKcal: 80 },
        });
        if (!stored) throw Error('Missing corrected meal');
        expect(mealFoodPortionLabel(stored)).toBe(displayed);
        expect(mealFoodEnergyLabel(stored)).toBe(displayedEnergy);
      } finally {
        await f?.close();
      }
    }),
);

test.each([
  ['g', 'g', '80 g'],
  ['ml', 'ml', '80 mL'],
  ['g', 'ml', '0.8인분'],
] as const)(
  'historical split with %s entered and %s basis cannot silently change the agreed physical amount',
  async (enteredUnit, oldUnit, previousDisplay) =>
    withReopenableDatabase(async disk => {
      const old = oldAmount(enteredUnit, oldUnit, 'legacy');
      let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
      try {
        f = await mountMeal(undefined, { database: disk.database, item: old });
        const prior = await f.item();
        if (!prior) throw Error('Missing legacy meal');
        expect(mealFoodPortionLabel(prior)).toBe(previousDisplay);
        await openCompactMealNutritionSnapshot();
        if (enteredUnit !== oldUnit) await chooseUnit(enteredUnit);
        await fireEvent.changeText(amount(), '200');
        await fireEvent.changeText(energy(), '80');
        await save();
        await expectInvalid();
        expect(amount()).toHaveDisplayValue('200');
        expect(await f.item()).toEqual(prior);
        await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        expect(await f.item()).toEqual(prior);
      } finally {
        await f?.close();
      }
    }),
);

test.each([
  [null, '100'],
  ['180', '180'],
] as const)(
  'a unit toggle neither reuses a prefilled number nor transfers a number entered in the old unit (%s)',
  async (beforeToggle, shownAmount) =>
    withReopenableDatabase(async disk => {
      const old = oldAmount('g', 'ml');
      const f = await mountMeal(undefined, {
        database: disk.database,
        item: old,
      });
      try {
        const prior = await f.item();
        await openCompactMealNutritionSnapshot();
        if (beforeToggle !== null)
          await fireEvent.changeText(amount(), beforeToggle);
        await chooseUnit('g');
        expect(amount()).toHaveDisplayValue(shownAmount);
        await fireEvent.changeText(energy(), '80');
        await save();
        await expectInvalid();
        expect(await f.item()).toEqual(prior);

        // A deliberate entry of the same displayed number is explicit.
        await fireEvent.changeText(amount(), '');
        await fireEvent.changeText(amount(), shownAmount);
        await save();
        await waitFor(async () =>
          expect(await f.item()).toMatchObject({
            servingUnit: 'g',
            servingAmount: Number(shownAmount),
            enteredQuantity: old.enteredQuantity,
            portion: shownAmount === '100' ? 1 : 0.56,
          }),
        );
      } finally {
        await f.close();
      }
    }),
);
