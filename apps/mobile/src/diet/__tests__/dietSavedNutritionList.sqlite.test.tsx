import { emptyMealNutrients } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet, View } from 'react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { manualMenuItem } from '../mealEdits';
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

const menu = '깻잎과 현미밥을 곁들인 합성 고구마 샐러드';

test.each([320, 920, 272])(
  'renders the shared nutrient totals and wrapping menu metadata in the %ipt Diet list',
  async width => {
    const originalWindow = Dimensions.get('window');
    Dimensions.set({ window: { ...originalWindow, width, fontScale: 3.12 } });
    const fixture = await dietScreenFixture('2026-12-07');
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const { mealId } = await saveExportMeal(
        fixture,
        '2026-12-07T03:00:00.000Z',
        1,
      );
      // The second photo-only meal deliberately exercises the excluded-meal case.
      await saveExportMeal(fixture, '2026-12-07T05:00:00.000Z', 1);
      const stored = (await fixture.repository.readMeal(mealId))!;
      await fixture.repository.updateMeal({
        ...stored.meal,
        partySize: 1,
        menuItems: [
          {
            ...manualMenuItem(menu),
            nutritionSource: 'ai_estimated',
            portion: 1.5,
            nutrientsPerServing: {
              ...emptyMealNutrients(),
              carbohydrateG: 12,
              proteinG: 0,
              sugarsG: 2,
              energyKcal: 0,
              sodiumMg: 125,
            },
          },
        ],
      });
      view = await render(
        <DietProviders
          repository={fixture.repository}
          session={fixture.session}
        >
          <View style={{ width }}>
            <DietHomeRoute actions={fixture.actions} />
          </View>
        </DietProviders>,
      );
      const list = await screen.findByTestId('diet-meals');
      await fireEvent(list, 'layout', { nativeEvent: { layout: { width } } });
      const day = within(screen.getByTestId('diet-nutrition-day'));
      const card = within(screen.getByTestId(`diet-meal-card-${mealId}`));
      const pill = card.getByText(`${menu} · 1.5인분`);
      expect(pill.parent?.parent).toHaveStyle({
        flexWrap: 'wrap',
        minWidth: 0,
      });
      expect(pill).not.toHaveProp('numberOfLines');
      expect(pill).not.toHaveProp('adjustsFontSizeToFit');
      expect(pill).not.toHaveProp('maxFontSizeMultiplier');
      expect(card.queryByTestId('diet-list-menu-nutrition-0')).toBeNull();
      for (const [key, value] of [
        ['carbohydrateG', '18 g'],
        ['proteinG', '0 g'],
        ['fatG', '- g'],
        ['sugarsG', '3 g'],
        ['energyKcal', '0 kcal'],
        ['sodiumMg', '188 mg'],
      ]) {
        expect(
          within(day.getByTestId(`diet-day-total-macro-${key}`)).getByText(
            value,
          ),
        ).toBeVisible();
        expect(
          within(card.getByTestId(`diet-meal-total-macro-${key}`)).getByText(
            value,
          ),
        ).toBeVisible();
      }
      const dayProtein = within(
        day.getByTestId('diet-day-total-macro-proteinG'),
      );
      const cardProtein = within(
        card.getByTestId('diet-meal-total-macro-proteinG'),
      );
      // Notes are still drawn, but VoiceOver announces each group only once.
      const expectDrawnNote = (
        cell: ReturnType<typeof within>,
        text: string,
      ) => {
        const node = cell.getByText(text, { includeHiddenElements: true });
        expect(node).toHaveProp('accessibilityElementsHidden', true);
        expect(StyleSheet.flatten(node.props.style)?.display).not.toBe('none');
        expect(StyleSheet.flatten(node.props.style)?.opacity).not.toBe(0);
      };
      expectDrawnNote(dayProtein, '확인된 항목 합계');
      expectDrawnNote(dayProtein, '추정 포함');
      expect(
        dayProtein.getByLabelText('0 g, 확인된 항목 합계, 추정 포함'),
      ).toBeVisible();
      expect(
        cardProtein.queryByText('확인된 항목 합계', {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      expectDrawnNote(cardProtein, '추정 포함');
      expect(cardProtein.getByLabelText('0 g, 추정 포함')).toBeVisible();
      expect(day.queryByText(/건 제외|참고용|일부 기록/)).toBeNull();
      expect(card.queryByText(/건 제외|참고용/)).toBeNull();
    } finally {
      await view?.unmount();
      fixture.close();
      Dimensions.set({ window: originalWindow });
    }
  },
);
