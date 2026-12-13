import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { useNavigationActionPlacement } from '../../navigation/useNavigationActionPlacement';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { duo, DuoHost, railIds } from '../testSupport/dietDuoSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const native =
  jest.requireActual<typeof import('react-native')>('react-native');
const flow = () =>
  screen
    .getByTestId('diet-screen')
    .children.map(child =>
      typeof child === 'string' ? child : (child.props.testID ?? child.type),
    );

test.each([
  { side: 'phone', fontScale: 1, width: 320, headingWidth: 188, rtl: false },
  { side: 'left', fontScale: 3.12, width: 540, headingWidth: 180, rtl: true },
  { side: 'right', fontScale: 1, width: 844, headingWidth: 238, rtl: false },
] as const)(
  'keeps the date, card, and count in the same layout owners on $side',
  async ({ side, fontScale, width, headingWidth, rtl }) => {
    const fixture = await dietScreenFixture('2026-12-07');
    const dimensions = jest
      .spyOn(native, 'useWindowDimensions')
      .mockReturnValue({
        height: 720,
        width,
        scale: 3,
        fontScale,
      });
    jest
      .mocked(useNavigationActionPlacement)
      .mockReturnValue(side === 'phone' ? 'header' : 'contextual');
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const saved = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 2);
    const route = <DietHomeRoute actions={fixture.actions} />;
    const view = await render(
      <View style={{ direction: rtl ? 'rtl' : 'ltr' }}>
        {side === 'phone' ? (
          <DietProviders
            repository={fixture.repository}
            session={fixture.session}
          >
            {route}
          </DietProviders>
        ) : (
          <DuoHost
            fixture={fixture}
            layout={{ ...duo, windowHeight: 572, railSide: side }}
          >
            {route}
          </DuoHost>
        )}
      </View>,
    );
    try {
      const card = () => screen.getByTestId(`diet-meal-card-${saved.mealId}`);
      await waitFor(() =>
        expect(card().props.accessibilityActions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ name: 'selectForExport' }),
          ]),
        ),
      );
      const date = screen.getByTestId('diet-date-heading');
      await fireEvent(date, 'layout', {
        nativeEvent: { layout: { width: headingWidth } },
      });
      const cardBefore = card();
      const expected = flow();
      const dateStyles = StyleSheet.flatten(date.props.style);
      const originalDate = within(date).getByTestId('diet-date-heading-measure')
        .props.children;
      expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
      await fireEvent(card(), 'accessibilityAction', {
        nativeEvent: { actionName: 'selectForExport' },
      });
      expect(card()).toBe(cardBefore);
      expect(card()).toBeSelected();
      expect(flow()).toEqual(expected);
      expect(StyleSheet.flatten(date.props.style)).toEqual(dateStyles);
      expect(date).toHaveAccessibleName(
        `${originalDate}, 식사 1개, 사진 2장 선택, 20장 중 2장`,
      );
      expect(date).toHaveProp('accessibilityHint', t('diet.date.choose'));
      const supplement = within(date).getByTestId(
        'diet-date-selection-overlay',
      );
      expect(supplement).toHaveStyle({
        position: 'absolute',
        top: 0,
        bottom: 0,
      });
      expect(supplement).toHaveProp('pointerEvents', 'none');
      expect(
        within(supplement).getByTestId('diet-selection-counter'),
      ).toHaveTextContent(headingWidth < 205 ? '1끼' : '식사 1개 · 사진 2장');
      expect(
        within(supplement).getByTestId('diet-selection-limit'),
      ).toHaveTextContent('2 / 20장');
      if (side !== 'phone') expect(railIds()).toContain('diet-export-delete');

      await fireEvent.press(screen.getByTestId('diet-export-cancel'));
      expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
      expect(flow()).toEqual(expected);
      expect(card()).toBe(cardBefore);
      expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
      expect(fixture.native.discardPhotos).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      dimensions.mockRestore();
      fixture.close();
    }
  },
);
