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

const snapshot = () => within(screen.getByTestId('diet-food-nutrition-form'));
const basisAmount = () =>
  snapshot().getByLabelText(t('diet.food.amountSection'));
const save = () =>
  fireEvent.press(screen.getByRole('button', { name: t('diet.food.save') }));
const back = () => fireEvent.press(screen.getByTestId('diet-food-editor-back'));

test.each(['g', 'ml'] as const)(
  'a conflicting unshared %s ratio requires a deliberate recorded amount correction',
  unit =>
    withReopenableDatabase(async disk => {
      const unitLabel = mealFoodUnitLabel(unit);
      // The ratio still reflects 125 per basis even though the currently
      // saved basis is 100. Changing nutrition is not editing the intake.
      const original = {
        ...item,
        servingAmount: 100,
        servingUnit: unit,
        servingLabel: '100 ' + unitLabel,
        enteredQuantity: { value: 100, unit },
        portion: 0.8,
      };
      let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
      try {
        f = await mountMeal(undefined, {
          database: disk.database,
          item: original,
        });
        const previous = await f.item();
        if (!previous) throw Error('Missing original recorded meal');
        const enterNewBasis = async () => {
          await fireEvent.changeText(basisAmount(), '200');
          await fireEvent.changeText(
            snapshot().getByLabelText('열량 (kcal)'),
            '80',
          );
          await save();
        };
        await openCompactMealNutritionSnapshot();
        await enterNewBasis();
        expect(await snapshot().findByRole('alert')).toHaveTextContent(
          t('diet.food.invalid'),
        );
        expect(basisAmount()).toHaveDisplayValue('200');
        expect(await f.item()).toEqual(previous);
        await back();
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        expect(await f.item()).toEqual(previous);

        await openCompactMealNutritionSnapshot();
        await back();
        const recorded = within(
          screen.getByTestId('diet-food-quantity-controls'),
        ).getByLabelText(t('diet.food.portion'));
        expect(recorded).toHaveDisplayValue('100');
        await fireEvent.changeText(recorded, '');
        await fireEvent.changeText(recorded, '100');
        await save();
        await waitFor(async () =>
          expect(await f?.item()).toMatchObject({ ...previous, portion: 1 }),
        );

        await openCompactMealNutritionSnapshot();
        await enterNewBasis();
        await waitFor(async () => expect((await f?.item())?.portion).toBe(0.5));
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        const corrected = await f.item();
        if (!corrected) throw Error('Missing deliberately corrected meal');
        expect(corrected).toMatchObject({
          enteredQuantity: previous.enteredQuantity,
          sharePeople: null,
          shareTotal: null,
          servingUnit: unit,
          servingAmount: 200,
          portion: 0.5,
          nutrientsPerServing: { energyKcal: 80 },
        });
        expect(mealFoodPortionLabel(corrected)).toBe('100 ' + unitLabel);
        expect(mealFoodEnergyLabel(corrected)).toBe('40 kcal');
      } finally {
        await f?.close();
      }
    }),
);
