import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { fireEvent, screen, within } from '@testing-library/react-native';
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

test.each([
  ['grams to volume', 'g', 1, 2, 'ml', '200', null, '100 g'],
  ['shared volume to grams', 'ml', 0.5, 1, 'g', '100', 2, '50 mL'],
  ['legacy ratio to volume', 'g', 0.8, 2, 'ml', '200', null, '100 g'],
  ['grams to serving count', 'g', 1, 0, 'servings', '2', null, '100 g'],
] as const)(
  'a new incompatible nutrition basis cannot be saved: %s',
  async (
    _scenario,
    unit,
    portion,
    nextOption,
    nextUnit,
    newAmount,
    people,
    shownAmount,
  ) =>
    withReopenableDatabase(async disk => {
      const original = {
        ...item,
        servingLabel: '100 ' + mealFoodUnitLabel(unit),
        servingUnit: unit,
        enteredQuantity: { value: 100, unit },
        portion,
        ...(people && { sharePeople: people, shareTotal: 1 }),
      };
      let f: Awaited<ReturnType<typeof mountMeal>> | undefined;
      try {
        f = await mountMeal(undefined, {
          database: disk.database,
          item: original,
        });
        const prior = await f.item();
        if (!prior) throw Error('Missing recorded measured meal');
        const priorEnergy = mealFoodEnergyLabel(prior);
        await openCompactMealNutritionSnapshot();
        const group = () =>
          within(screen.getByTestId('diet-food-nutrition-form'));
        await changeUnit(nextOption, 'diet-food-snapshot-unit-select');
        expect(
          group().getByTestId('diet-food-snapshot-unit-select'),
        ).toHaveProp('accessibilityValue', {
          text:
            nextUnit === 'servings'
              ? t('diet.food.unitServings')
              : mealFoodUnitLabel(nextUnit),
        });
        await fireEvent.changeText(
          group().getByLabelText(t('diet.food.amountSection')),
          newAmount,
        );
        await fireEvent.changeText(group().getByLabelText('열량 (kcal)'), '80');
        await fireEvent.press(
          screen.getByRole('button', { name: t('diet.food.save') }),
        );
        expect(await group().findByRole('alert')).toHaveTextContent(
          t('diet.food.invalid'),
        );
        expect(
          group().getByLabelText(t('diet.food.amountSection')),
        ).toHaveDisplayValue(newAmount);
        expect(await f.item()).toEqual(prior);

        await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
        expect(screen.queryByTestId('diet-food-nutrition-form')).toBeNull();
        await f.close();
        f = undefined;
        disk.reopen();
        f = await mountMeal(undefined, {
          database: disk.database,
          reopen: true,
        });
        const saved = await f.item();
        expect(saved).toEqual(prior);
        if (!saved) throw Error('Missing reopened measured meal');
        expect(mealFoodPortionLabel(saved)).toBe(shownAmount);
        expect(mealFoodEnergyLabel(saved)).toBe(priorEnergy);
        expect(saved.foodRef).toEqual(original.foodRef);
      } finally {
        await f?.close();
      }
    }),
);
