import { emptyMealNutrients, newMealFromPhotos } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { MealMenuEditor } from '../MealMenuEditor';
import { manualMenuItem } from '../mealEdits';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const menu = {
  ...manualMenuItem('합성 메뉴'),
  nutritionSource: 'user_custom' as const,
  portion: 1.5,
  nutrientsPerServing: {
    ...emptyMealNutrients(),
    energyKcal: 10,
    carbohydrateG: 12,
    proteinG: 0,
    sugarsG: 3,
  },
};

test.each([320, 760])(
  'keeps menu name, amount, macros and removal distinct at %dpt',
  async width => {
    const onSave = jest.fn(async () => true);
    const onEditFood = jest.fn();
    const meal = {
      ...newMealFromPhotos(
        'synthetic-meal',
        [preparedPhoto('synthetic-photo')],
        '2026-12-07T03:00:00.000Z',
      ),
      menuItems: [menu, manualMenuItem('두 번째 메뉴')],
    };
    const component = (disabled: boolean) => (
      <View style={{ width }}>
        <MealMenuEditor
          meal={meal}
          disabled={disabled}
          onSave={onSave}
          onEditFood={onEditFood}
        />
      </View>
    );
    const view = await render(component(false));
    const row = within(screen.getByTestId('diet-meal-menu-row-0'));
    expect(row.getByTestId('diet-meal-menu-item-0')).toHaveDisplayValue(
      menu.name,
    );
    const amount = row.getByTestId('diet-meal-menu-serving-0');
    expect(within(amount).getByText('1.5인분')).toBeVisible();
    expect(within(amount).getByText('15 kcal')).toBeVisible();
    expect(within(amount).queryByText('직접 입력')).toBeNull();
    expect(amount).toHaveAccessibleName('합성 메뉴, 1.5인분, 15킬로칼로리');

    const macros = within(row.getByTestId('diet-detail-menu-nutrition-0'));
    expect(
      macros.getByTestId('diet-detail-menu-nutrition-0-carbohydrateG'),
    ).toHaveAccessibleName(/18 g/);
    expect(
      macros.getByTestId('diet-detail-menu-nutrition-0-proteinG'),
    ).toHaveAccessibleName(/0 g/);
    expect(
      macros.getByTestId('diet-detail-menu-nutrition-0-fatG'),
    ).toHaveAccessibleName(/영양 정보 없음/);
    expect(
      macros.getByTestId('diet-detail-menu-nutrition-0-sugarsG'),
    ).toHaveAccessibleName(/4.5 g/);

    const remove = row.getByTestId('diet-meal-menu-remove-0');
    expect(remove).toHaveAccessibleName(/합성 메뉴/);
    expect(remove).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(amount);
    expect(onEditFood).toHaveBeenCalledWith(menu, 0);
    expect(onSave).not.toHaveBeenCalled();

    await view.rerender(component(true));
    await fireEvent.press(row.getByTestId('diet-meal-menu-remove-0'));
    expect(onSave).not.toHaveBeenCalled();

    await view.rerender(component(false));
    await fireEvent.press(row.getByTestId('diet-meal-menu-remove-0'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        menuItems: [expect.objectContaining({ name: '두 번째 메뉴' })],
      }),
    );
  },
);
