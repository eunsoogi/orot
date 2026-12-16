import { appRadii } from '../../layout/appRadii';
import { appColors } from '../../layout/appColors';
import '../../../test-support/mocks/hiddenSymbols';
import { emptyMealNutrients, newMealFromPhotos } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { appTypography } from '../../layout/appTypography';
import { MealMenuEditor } from '../MealMenuEditor';
import { manualMenuItem } from '../mealEdits';
import { preparedPhoto } from '../testSupport/dietTestSupport';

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
      menuItems: [
        menu,
        manualMenuItem('길어도 편집할 수 있는 두 번째 합성 메뉴 이름'),
      ],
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
    expect(screen.getByTestId('diet-meal-menu-item-1')).toHaveDisplayValue(
      '길어도 편집할 수 있는 두 번째 합성 메뉴 이름',
    );
    expect(screen.getByTestId('diet-meal-menu-item-1')).toBeVisible();
    expect(screen.getByTestId('diet-meal-menu-item-1')).toBeEnabled();
    const row = within(screen.getByTestId('diet-meal-menu-row-0'));
    expect(row.getByTestId('diet-meal-menu-name-pill-0')).toHaveStyle({
      borderRadius: appRadii.full,
      backgroundColor: appColors.surface,
    });
    expect(row.getByTestId('diet-meal-menu-item-0')).toHaveDisplayValue(
      menu.name,
    );
    expect(row.getByTestId('diet-meal-menu-item-0')).toHaveAccessibleName(
      '메뉴 이름 수정',
    );
    expect(screen.getAllByTestId('diet-meal-menu-separator')).toHaveLength(1);
    const amount = row.getByTestId('diet-meal-menu-serving-0');
    expect(within(amount).getByText('1.5인분')).toBeVisible();
    expect(within(amount).queryByText('15 kcal')).toBeNull();
    expect(within(amount).queryByText('직접 입력')).toBeNull();
    expect(amount).toHaveAccessibleName('합성 메뉴, 1.5인분, 15킬로칼로리');

    const metric = (key: string) =>
      row.getByTestId(`diet-detail-menu-nutrition-0-${key}`);
    expect(metric('energyKcal')).toHaveTextContent(/열량\s*15 kcal/);
    expect(metric('energyKcal')).toHaveStyle({ flexGrow: 1 });
    expect(within(metric('energyKcal')).getByText('15 kcal')).toHaveStyle({
      fontSize: appTypography.title3.fontSize,
    });
    expect(metric('carbohydrateG')).toHaveTextContent(/탄수화물\s*18 g/);
    expect(metric('proteinG')).toHaveTextContent(/단백질\s*0 g/);
    expect(
      within(metric('fatG')).getByLabelText('영양 정보 없음'),
    ).toBeVisible();
    expect(metric('sugarsG')).toHaveTextContent(/당류\s*4\.5 g/);

    expect(
      within(metric('sodiumMg')).getByLabelText('영양 정보 없음'),
    ).toBeVisible();
    expect(
      screen.getByTestId('diet-detail-menu-nutrition-1-sodiumMg'),
    ).toBeVisible();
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
        menuItems: [
          expect.objectContaining({
            name: '길어도 편집할 수 있는 두 번째 합성 메뉴 이름',
          }),
        ],
      }),
    );
  },
);
