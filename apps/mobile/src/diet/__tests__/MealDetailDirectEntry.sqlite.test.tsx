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
import { appColors } from '../../layout/appColors';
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
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ value: { name: '보라' } }),
}));

const native =
  jest.requireActual<typeof import('react-native')>('react-native');

test.each([
  { width: 320, fontScale: 1, rtl: false, photos: 1 },
  { width: 690, fontScale: 1, rtl: false, photos: 1 },
  { width: 920, fontScale: 1, rtl: false, photos: 3 },
  { width: 320, fontScale: 3.12, rtl: true, photos: 1 },
])(
  'leads with a full-width photo and opens dedicated search at $width',
  async ({ width, fontScale, rtl, photos }) => {
    const dimensions = jest
      .spyOn(native, 'useWindowDimensions')
      .mockReturnValue({
        width: width + 40,
        height: 680,
        scale: 3,
        fontScale,
      });
    const fixture = await dietScreenFixture();
    const analysis = fakeDietMenuAnalysis({ gate: passedGate() });
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const { mealId } = await saveExportMeal(
      fixture,
      '2026-12-07T03:44:00.000Z',
      photos,
    );
    fixture.session.update({
      openMealId: mealId,
    });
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
      await fireEvent(layout, 'layout', {
        nativeEvent: { layout: { width } },
      });
      const primary = within(layout).getByTestId('diet-meal-menu-primary');
      const secondary = within(layout).getByTestId(
        'diet-meal-detail-secondary',
      );
      const photo = within(layout).getByTestId('diet-meal-detail-photo-cell');
      expect(primary.parent).toBe(secondary.parent);
      const content = within(layout).getByTestId('diet-meal-detail-content');
      const fields = within(content).getByTestId('diet-meal-detail-panels');
      const wide = fontScale === 1 && width >= 690;
      expect(photo.parent?.props.testID).toBe('diet-meal-detail-content');
      expect(fields.parent?.props.testID).toBe('diet-meal-detail-content');
      expect(photo.parent?.children.indexOf(photo)).toBe(0);
      expect(content).toHaveStyle({ width });
      expect(photo).toHaveStyle({ width: '100%' });
      expect(StyleSheet.flatten(fields.props.style).flexDirection).toBe(
        wide ? 'row' : undefined,
      );
      expect(
        within(primary).getByTestId('diet-meal-menu-add-actions'),
      ).toHaveStyle({
        alignItems: 'flex-start',
      });
      expect(primary.parent?.children.indexOf(primary)).toBeGreaterThan(
        secondary.parent?.children.indexOf(secondary) ?? -1,
      );
      expect(StyleSheet.flatten(primary.props.style).padding).toBeGreaterThan(
        0,
      );
      expect(
        within(primary).getByRole('header', { name: '등록한 메뉴' }),
      ).toBeVisible();
      expect(
        within(primary).getByTestId('diet-meal-food-search'),
      ).toHaveAccessibleName('음식 검색');
      const analysisButton = within(primary).getByRole('button', {
        name: '보라가 사진을 분석해요',
      });
      expect(analysisButton).toHaveProp('testID', 'diet-meal-ai-menu');
      expect(
        within(analysisButton).getByText('보라가 사진을 분석해요'),
      ).toBeVisible();
      expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
      expect(screen.queryByTestId('diet-meal-menu-more')).toBeNull();
      expect(screen.queryByTestId('diet-meal-photo-capture-time')).toBeNull();
      expect(within(photo).getByTestId('diet-meal-photo-pager')).toHaveStyle({
        width: '100%',
        aspectRatio: 4 / 3,
      });
      expect(
        within(photo).queryByTestId('diet-meal-photo-time-value'),
      ).toBeNull();
      expect(
        within(secondary).getByTestId('diet-meal-time-edit'),
      ).toBeEnabled();
      expect(within(photo).getByTestId('diet-meal-add-photo')).toBeEnabled();
      expect(within(photo).getByTestId('diet-meal-remove-photo')).toBeEnabled();
      expect(screen.queryByTestId('diet-meal-photo-manage')).toBeNull();
      for (const id of ['diet-meal-add-photo', 'diet-meal-remove-photo']) {
        expect(within(photo).getByTestId(id)).toHaveStyle({
          width: 44,
          height: 44,
        });
        expect(within(photo).getByTestId(`${id}-glyph`)).toHaveStyle({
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
      await fireEvent.press(
        within(primary).getByTestId('diet-meal-food-search'),
      );
      const search = await screen.findByTestId('diet-food-search-screen');
      expect(screen.getByTestId('diet-food-search-sheet')).toHaveProp(
        'presentationStyle',
        'pageSheet',
      );
      const surface = screen.getByTestId('diet-food-search-surface');
      expect(surface).toHaveStyle({ backgroundColor: appColors.background });
      expect(
        within(surface).getByTestId('diet-food-search-close'),
      ).toBeEnabled();
      expect(
        within(surface).queryByRole('header', { name: t('diet.food.search') }),
      ).toBeNull();
      const input = within(search).getByTestId('diet-food-search-input');
      expect(input).toBeEnabled();
      expect(input).toHaveAccessibleName(t('diet.food.search'));
      await fireEvent.changeText(
        within(search).getByTestId('diet-food-search-input'),
        '합성 메뉴',
      );
      expect(screen.getByTestId('diet-food-search-input')).toHaveDisplayValue(
        '합성 메뉴',
      );
      const result = await within(search).findByText('합성 음식 검색 결과');
      expect(within(search).queryByText(/공공 DB|synthetic/)).toBeNull();
      await fireEvent.press(result);
      expect(
        screen.getByRole('header', { name: '합성 음식 검색 결과' }),
      ).toBeVisible();
      expect(within(surface).queryByText(/공공 DB|synthetic/)).toBeNull();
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
