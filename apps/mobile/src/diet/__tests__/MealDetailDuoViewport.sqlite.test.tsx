import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { NavigationActionBar } from '../../navigation/NavigationActionBar';
import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../../navigation/NavigationGeometryProvider';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import type { NavigationRootLayout } from '../../navigation/navigationRootLayout';
import { pageHeadingHorizontalInset } from '../../layout/pageHeadingPresentation';
import { MealDetailRoute } from '../MealDetailRoute';
import { acknowledgeMealExport } from '../dietExportAcknowledgement';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  railActions,
  railIds,
} from '../testSupport/dietDuoSupport';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

jest.mock('../dietExportAcknowledgement', () => ({
  acknowledgeMealExport: jest.fn(async () => false),
}));

const native =
  jest.requireActual<typeof import('react-native')>('react-native');
const sides = ['right', 'left'] as const;
const screenWidth = 860;
const screenHeight = 780;
const nativeRailWidth = 48;
const reservedRailWidth = nativeRailWidth + 24;
const usableWidth = screenWidth - reservedRailWidth;
const photoWidth = usableWidth - 2 * pageHeadingHorizontalInset;
const widthOf = (testID: string) =>
  StyleSheet.flatten(screen.getByTestId(testID).props.style).width;

function MeasuredDetail({
  layout,
  fixture,
}: {
  readonly layout: NavigationRootLayout;
  readonly fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
}) {
  const geometry = useNavigationGeometry();
  const content = resolveNavigationContentFrame(geometry, layout);
  return (
    <NavigationContentFrameContext.Provider value={content}>
      <NavigationRouteScrollView>
        <MealDetailRoute actions={fixture.actions} />
      </NavigationRouteScrollView>
    </NavigationContentFrameContext.Provider>
  );
}

test.each(sides)(
  'fits the %s unfolded rail and retains the same meal through sheet cancellation',
  async side => {
    const fixture = await dietScreenFixture('2026-12-07');
    const dimensions = jest
      .spyOn(native, 'useWindowDimensions')
      .mockReturnValue({
        width: screenWidth,
        height: screenHeight,
        scale: 3,
        fontScale: 1,
      });
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const { mealId, photoIds } = await saveExportMeal(
      fixture,
      '2026-12-07T03:34:10.000Z',
      2,
    );
    fixture.session.update({ openMealId: mealId });
    const saved = await fixture.repository.readMeal(mealId);
    const layout = {
      ...duo,
      contentWidth: usableWidth,
      reservedRightWidth: reservedRailWidth,
      windowHeight: screenHeight,
      railSide: side,
    };
    const geometry = {
      windowBounds: { x: 0, y: 0, width: screenWidth, height: screenHeight },
      safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: true,
      navigationSide: side,
      navigationWidth: nativeRailWidth,
    } satisfies NavigationGeometryPayload;
    const back = jest.fn();
    const controller = createNavigationController<'diet'>('diet');
    const view = await render(
      <NavigationGeometryProvider>
        <DuoHost
          fixture={fixture}
          layout={layout}
          renderActions={pageActions => (
            <NavigationActionBar
              controller={controller}
              pageActions={pageActions}
              routeBackAction={{ onPress: back }}
              safeAreaHandledByParent
            />
          )}
        >
          <MeasuredDetail layout={layout} fixture={fixture} />
        </DuoHost>
      </NavigationGeometryProvider>,
    );
    try {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor'),
        'geometryChange',
        { nativeEvent: geometry },
      );
      const detail = await screen.findByTestId('diet-meal-detail-layout');
      // Even if pre-fold layout reports the entire display, the shell's measured
      // content frame trims the rail and the existing two detail gutters.
      await fireEvent(detail, 'layout', {
        nativeEvent: { layout: geometry.windowBounds },
      });
      expect(widthOf('diet-meal-detail-content')).toBe(photoWidth);
      expect(screen.getByTestId('diet-meal-detail-photo-cell')).toHaveStyle({
        width: '100%',
      });
      expect(screen.getByTestId('diet-meal-photo-pager')).toHaveStyle({
        width: '100%',
        aspectRatio: 4 / 3,
      });
      expect(screen.queryByTestId('diet-meal-photo-time-value')).toBeNull();
      const rail = () => screen.getByTestId('navigation-right-rail');
      const share = () =>
        railActions().find(action => action.id === 'diet-meal-export');
      const assertRail = () => {
        expect(rail().props.layoutMode).toBe(side);
        expect(rail().props.actions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'back', testID: 'navigation-back' }),
          ]),
        );
        expect(railIds()).toEqual(['diet-meal-export', 'diet-meal-delete']);
        expect(share()).toMatchObject({ railAnchor: 'top' });
        expect(railActions()[1]).toMatchObject({
          railAnchor: 'bottom',
          destructive: true,
        });
      };
      const exportDisabled = () => share()?.disabled;
      assertRail();
      await waitFor(() => expect(exportDisabled()).not.toBe(true));

      await fireEvent(
        screen.getByTestId('diet-meal-photo-open-' + photoIds[0]),
        'accessibilityAction',
        {
          nativeEvent: { actionName: 'increment' },
        },
      );
      expect(
        screen.getByTestId('diet-meal-photo-open-' + photoIds[1]).props
          .accessibilityElementsHidden,
      ).toBe(false);

      await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
      await waitFor(() => expect(exportDisabled()).toBe(true));
      await fireEvent.press(await screen.findByTestId('diet-meal-time-cancel'));
      await waitFor(() => expect(exportDisabled()).not.toBe(true));
      assertRail();

      await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
      await screen.findByTestId('diet-food-search-input');
      const search = within(screen.getByTestId('diet-food-search-sheet'));
      expect(search.queryByTestId('diet-food-search-close')).toBeNull();
      const childWindow = geometry.windowBounds;
      await fireEvent(
        search.getByTestId('diet-food-search-surface-stage'),
        'layout',
        { nativeEvent: { layout: childWindow } },
      );
      await fireEvent(
        search.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            viewportBounds: childWindow,
            safeAreaInsets: {
              ...geometry.safeAreaInsets,
              left: side === 'left' ? 84 : 0,
            },
            windowObservationID: '6ad18257-fd04-497f-8edf-47d5400a6898',
            attachedRailReceipt: 'e162e5cf-8d0e-4fd5-bdde-4034ff707453',
            navigationFrame: {
              x: side === 'left' ? 0 : childWindow.width - 64,
              y: 48,
              width: nativeRailWidth,
              height: childWindow.height - 96,
            },
          },
        },
      );
      expect(search.getByTestId('diet-food-search-close-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      await fireEvent.press(search.getByTestId('diet-food-search-close'));
      expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
      assertRail();
      expect(
        screen.getByTestId('diet-meal-photo-open-' + photoIds[1]).props
          .accessibilityElementsHidden,
      ).toBe(false);

      await pressRail('diet-meal-export');
      await waitFor(() => expect(acknowledgeMealExport).toHaveBeenCalled());
      expect(fixture.native.exportStampedPhotos).not.toHaveBeenCalled();
      expect(await fixture.repository.readMeal(mealId)).toEqual(saved);
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(back).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      dimensions.mockRestore();
      fixture.close();
      jest.clearAllMocks();
    }
  },
);
