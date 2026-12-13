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
import { formatDayHeading } from '../dietFormat';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
  railIds,
} from '../testSupport/dietDuoSupport';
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
  { side: 'phone', fontScale: 1, width: 320, rtl: false },
  { side: 'left', fontScale: 3.12, width: 540, rtl: true },
  { side: 'right', fontScale: 1, width: 844, rtl: false },
] as const)(
  'keeps the original date and card in the same layout owners on $side',
  async ({ side, fontScale, width, rtl }) => {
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
      const cardBefore = card();
      const expected = flow();
      const dateStyles = StyleSheet.flatten(date.props.style);
      const originalDate = t('diet.date.todayLabel', {
        date: formatDayHeading('2026-12-07'),
      });
      expect(date).toHaveAccessibleName(originalDate);
      expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
      await fireEvent(card(), 'accessibilityAction', {
        nativeEvent: { actionName: 'selectForExport' },
      });
      expect(card()).toBe(cardBefore);
      expect(card()).toBeSelected();
      expect(flow()).toEqual(expected);
      expect(StyleSheet.flatten(date.props.style)).toEqual(dateStyles);
      expect(date).toHaveAccessibleName(originalDate);
      expect(date).toHaveProp('accessibilityHint', t('diet.date.choose'));
      expect(date).toHaveStyle({ minHeight: 44 });
      expect(screen.queryByTestId('diet-selection-bar')).toBeNull();
      expect(screen.queryByTestId('diet-selection-counter')).toBeNull();
      expect(screen.queryByTestId('diet-selection-limit')).toBeNull();
      expect(within(date).queryByText(/1끼|2 \/ 20장/)).toBeNull();
      if (side === 'phone') {
        expect(screen.getByTestId('diet-export-execute')).toHaveAccessibleName(
          '식사 1개, 사진 2장 내보내기',
        );
      } else {
        expect(railIds()).toContain('diet-export-delete');
        expect(railActions()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: 'diet-export-execute',
              accessibilityLabel: '식사 1개, 사진 2장 내보내기',
            }),
          ]),
        );
      }

      if (side === 'phone') {
        await fireEvent.press(screen.getByTestId('diet-export-cancel'));
      } else {
        expect(screen.queryByTestId('diet-export-cancel')).toBeNull();
        await pressRail('diet-export-cancel');
      }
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
