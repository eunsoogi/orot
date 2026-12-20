import {
  emptyMealNutrients,
  newMealFromPhotos,
  type MealMenuItem,
} from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { MealMenuEditor } from '../MealMenuEditor';

const item: MealMenuItem = {
  name: '합성 식사',
  nameSource: 'manual',
  nutritionSource: 'user_custom',
  foodRef: null,
  servingLabel: '1회',
  servingAmount: null,
  servingUnit: null,
  nutrientsPerServing: {
    ...emptyMealNutrients(),
    energyKcal: 147,
    carbohydrateG: 10,
    proteinG: 0,
    sodiumMg: 0,
  },
  portion: 1,
  shareTotal: null,
  sharePeople: null,
};

const now = '2026-12-13T00:00:00.000Z';
const meal = {
  ...newMealFromPhotos(
    'synthetic-meal',
    [{ capturedAt: now, utcOffsetMinutes: 540, timeSource: 'exif' }],
    now,
  ),
  menuItems: [item],
};

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
afterEach(() =>
  Dimensions.set({ window: originalWindow, screen: originalScreen }),
);

test.each([
  [320, 1],
  [320, 3.12],
  [820, 1.5],
])(
  'keeps a single compact menu row and the exact edit/remove actions at %ipt with font scale %s',
  async (width, fontScale) => {
    const frame = { ...originalWindow, width, fontScale };
    Dimensions.set({ window: frame, screen: frame });
    const onSave = jest.fn(async () => true);
    const onEditFood = jest.fn();
    await render(
      <View style={{ width }}>
        <MealMenuEditor
          meal={meal}
          disabled={false}
          onSave={onSave}
          onEditFood={onEditFood}
        />
      </View>,
    );
    const row = screen.getByTestId('diet-meal-menu-row-0');
    expect(StyleSheet.flatten(row.props.style).backgroundColor).toBeUndefined();
    const copy = within(row).getByTestId('diet-meal-menu-copy-0');
    expect(copy).toHaveStyle({ flexWrap: 'wrap' });
    const pill = within(copy).getByTestId('diet-meal-menu-name-pill-0');
    const name = within(pill).getByTestId('diet-meal-menu-item-0');
    const label = t('diet.detail.menuEditName');
    expect(within(pill).getByLabelText(label)).toBe(name);
    expect(name.props.editable).not.toBe(false);
    expect(name.props.allowFontScaling).not.toBe(false);
    expect(within(row).getAllByText('147 kcal')).toHaveLength(1);
    expect(within(row).getByText('0 mg')).toBeVisible();
    expect(within(row).queryByText(/직접 입력|출처|provider/u)).toBeNull();
    const edit = within(copy).getByTestId('diet-meal-menu-serving-0');
    expect(edit).toHaveStyle({ minHeight: 44 });
    await fireEvent.press(edit);
    expect(onEditFood).toHaveBeenCalledWith(item, 0);
    expect(onSave).not.toHaveBeenCalled();

    const trash = screen.getByTestId('diet-meal-menu-remove-0');
    expect(trash).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(trash);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: meal.id, menuItems: [] }),
    );
  },
);
