import { emptyMealNutrients } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { t } from '../../i18n';
import { MealDetailRoute } from '../MealDetailRoute';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

const native =
  jest.requireActual<typeof import('react-native')>('react-native');

test.each([
  { width: 320, fontScale: 1, rtl: false, photos: 1 },
  { width: 690, fontScale: 1, rtl: false, photos: 1 },
  { width: 920, fontScale: 1, rtl: false, photos: 3 },
  { width: 320, fontScale: 3.12, rtl: true, photos: 1 },
])(
  'shows search and photo AI directly with secondary cover and pills at $width',
  async ({ width, fontScale, rtl, photos }) => {
    const dimensions = jest
      .spyOn(native, 'useWindowDimensions')
      .mockReturnValue({ width: width + 32, height: 680, scale: 3, fontScale });
    const fixture = await dietScreenFixture();
    const analysis = fakeDietMenuAnalysis({ gate: passedGate() });
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const { mealId } = await saveExportMeal(
      fixture,
      '2026-12-07T03:44:00.000Z',
      photos,
    );
    fixture.session.update({ openMealId: mealId });
    jest.mocked(searchLocalMealFoods).mockResolvedValue([
      {
        kind: 'public',
        food: {
          name: '합성 음식 검색 결과',
          code: 'synthetic-food',
          dataVersion: 'synthetic',
          kind: 'raw',
          representativeName: null,
          category: null,
          manufacturer: null,
          sourceName: null,
          servingReference: null,
          foodWeight: null,
          nutrientBasis: '100 g',
          nutrients: emptyMealNutrients(),
          createdOn: null,
          match: 'exact',
        },
      },
    ]);
    const rendered = await render(
      <DietProviders
        repository={fixture.repository}
        session={fixture.session}
        analysis={analysis}
      >
        <View style={{ direction: rtl ? 'rtl' : 'ltr' }}>
          <NavigationRouteScrollView testID="meal-direct-scroll">
            <MealDetailRoute actions={fixture.actions} />
          </NavigationRouteScrollView>
        </View>
      </DietProviders>,
    );
    try {
      const layout = await screen.findByTestId('diet-meal-detail-layout');
      await fireEvent(layout, 'layout', { nativeEvent: { layout: { width } } });
      const primary = within(layout).getByTestId('diet-meal-menu-primary');
      const secondary = within(layout).getByTestId(
        'diet-meal-detail-secondary',
      );
      expect(layout.children[0]).not.toBeUndefined();
      expect(primary.parent).toBe(secondary.parent);
      expect(primary.parent?.children.indexOf(primary)).toBeLessThan(
        secondary.parent?.children.indexOf(secondary) ?? 0,
      );
      expect(StyleSheet.flatten(primary.props.style).padding).toBeGreaterThan(
        0,
      );
      expect(within(primary).getByTestId('diet-food-search-input')).toHaveProp(
        'editable',
        true,
      );
      expect(
        within(primary).getByTestId('diet-meal-ai-menu'),
      ).toHaveAccessibleName('사진으로 AI 분석');
      expect(screen.queryByTestId('diet-meal-menu-add')).toBeNull();
      expect(
        within(secondary).getByTestId('diet-meal-photo-pager'),
      ).toHaveStyle({
        width: '100%',
        height: fontScale > 1.5 ? Math.ceil(104 + 70 * fontScale) : 168,
      });
      const time = within(secondary).getByTestId(
        'diet-meal-photo-capture-time',
      );
      expect(time).toHaveStyle({
        position: 'absolute',
        top: 0,
        bottom: 0,
        justifyContent: 'center',
      });
      expect(within(time).getByTestId('diet-meal-capture-clock')).toHaveStyle({
        fontWeight: '700',
      });
      expect(within(time).getByTestId('diet-meal-capture-date')).toHaveStyle({
        fontWeight: '700',
      });
      expect(
        within(secondary).getByTestId('diet-meal-time-edit'),
      ).toBeEnabled();
      expect(
        within(secondary).getByTestId('diet-meal-add-photo'),
      ).toBeEnabled();
      expect(
        within(secondary).getByTestId('diet-meal-remove-photo'),
      ).toBeEnabled();
      expect(screen.queryByTestId('diet-meal-photo-manage')).toBeNull();
      for (const id of ['diet-meal-add-photo', 'diet-meal-remove-photo']) {
        expect(within(secondary).getByTestId(id)).toHaveStyle({
          width: 44,
          height: 44,
        });
        expect(within(secondary).getByTestId(`${id}-glyph`)).toHaveStyle({
          width: 28,
          height: 28,
        });
      }
      expect(
        within(secondary).getByTestId('diet-meal-slot-dinner'),
      ).toBeEnabled();
      await fireEvent.press(
        within(secondary).getByTestId('diet-meal-slot-dinner'),
      );
      await waitFor(async () =>
        expect((await fixture.repository.readMeal(mealId))?.meal.slot).toBe(
          'dinner',
        ),
      );
      await fireEvent.press(within(secondary).getByTestId('diet-meal-party-2'));
      await waitFor(async () =>
        expect(
          (await fixture.repository.readMeal(mealId))?.meal.partySize,
        ).toBe(2),
      );
      await fireEvent.changeText(
        within(primary).getByTestId('diet-food-search-input'),
        '합성 메뉴',
      );
      expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
        '합성 메뉴',
      );
      await fireEvent.press(await screen.findByText('합성 음식 검색 결과'));
      expect(
        screen.getByRole('header', { name: '합성 음식 검색 결과' }),
      ).toBeVisible();
      await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
      expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
        '합성 메뉴',
      );
      await fireEvent.press(
        screen.getByText(t('diet.food.addAsNamed', { name: '합성 메뉴' })),
      );
      await waitFor(async () =>
        expect(
          (await fixture.repository.readMeal(mealId))?.meal.menuItems.map(
            x => x.name,
          ),
        ).toEqual(['합성 메뉴']),
      );
      expect(fixture.actions.push).not.toHaveBeenCalled();
      expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
    } finally {
      await rendered.unmount();
      fixture.close();
      dimensions.mockRestore();
    }
  },
);
