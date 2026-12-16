import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { createNavigationController } from '../../navigation/navigationController';
import { createNavigationRootTabs } from '../../navigation/rootTabs';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.restoreAllMocks();
});

test.each([390, 320, 951, 391])(
  'Diet + and Share are outside the real scroll clip at %s points',
  async width => {
    jest
      .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
      .mockReturnValue({
        width,
        height: 760,
        fontScale: width === 320 ? 2.4 : 1,
        scale: 3,
      });
    const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
    const controller = createNavigationController('main');
    const tabs = createNavigationRootTabs('diet', jest.fn());
    const mount = await render(
      <SafeAreaInsetsContext.Provider
        value={{ top: 59, bottom: 34, left: 0, right: 0 }}
      >
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          rootTabs={() => tabs}
          surface={NavigationGlassFallbackSurface}
        >
          {() => (
            <DietProviders
              repository={fixture.repository}
              session={fixture.session}
            >
              <NavigationRouteScrollView testID="active-diet-scroll">
                <DietHomeRoute actions={fixture.actions} />
              </NavigationRouteScrollView>
            </DietProviders>
          )}
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>,
    );
    try {
      if (width === 390) {
        expect(
          screen.queryByTestId('navigation-route-floating-header'),
        ).toBeNull();
        expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
        expect(screen.getAllByTestId('diet-add')).toHaveLength(1);
      }
      if (width === 951 || width === 391) {
        // The 951pt fixture is genuinely Duo even while no side rail is measured.
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          {
            nativeEvent: {
              ...openGeometry,
              hasHinge: width === 951,
              navigationSide: 'bottom',
              navigationFrame: { x: 0, y: 603, width, height: 52 },
              ...(width === 391
                ? {
                    windowBounds: { x: 0, y: 0, width, height: 669 },
                    safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
                    reservedRegions: [
                      {
                        ...openGeometry.reservedRegions[2],
                        frame: { x: 113, y: 40, width: 278, height: 125 },
                      },
                    ],
                  }
                : { systemTopBarFrame: { x: 0, y: 0, width, height: 42 } }),
            },
          },
        );
      }
      if (width === 320 || width === 390) {
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          {
            nativeEvent: {
              windowBounds: { x: 0, y: 0, width, height: 760 },
              safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
              reservedRegionsSupported: false,
              reservedRegions: [],
              hasHinge: false,
            },
          },
        );
      }
      await screen.findByTestId('diet-meal-card-' + meal.mealId);
      const scroll = () => screen.getByTestId('active-diet-scroll');
      if (width === 951) {
        expect(
          screen.queryByTestId('navigation-route-floating-header'),
        ).toBeNull();
        expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
        expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
        for (const id of ['diet-add', 'diet-export-select']) {
          expect(within(scroll()).queryByTestId(id)).toBeNull();
          expect(screen.getAllByTestId(id)).toHaveLength(1);
        }
        fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
        await fireEvent.press(screen.getByTestId('diet-add'));
        await waitFor(() =>
          expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
        );
        return;
      }
      const chrome = () =>
        screen.getByTestId('navigation-route-floating-header');
      const gearPosition = StyleSheet.flatten(
        screen.getByTestId('navigation-floating-settings').props.style,
      );
      if (width === 391) {
        expect(
          within(chrome()).getByTestId('diet-home-title-row'),
        ).not.toHaveStyle({ paddingEnd: expect.any(Number) });
        const actionBand = StyleSheet.flatten(
          within(chrome()).getByTestId('diet-home-title-actions').props.style,
        );
        expect(actionBand.minHeight).toBe(44);
        // Physical blocker ends at 165 in window points; admitted lane begins at 59.
        expect(actionBand.marginTop).toBeGreaterThanOrEqual(165 - 59);
        expect(actionBand.end).toBeUndefined();
      }
      for (const id of ['diet-add', 'diet-export-select']) {
        expect(within(scroll()).queryByTestId(id)).toBeNull();
        expect(within(chrome()).getByTestId(id)).toHaveStyle({
          width: 44,
          height: 44,
        });
      }
      expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
      const bodyStyle = StyleSheet.flatten(
        screen.getByTestId('diet-screen').props.style,
      );
      await fireEvent.scroll(scroll(), {
        nativeEvent: { contentOffset: { x: 0, y: 180 } },
      });
      expect(scroll()).toHaveProp('scrollEnabled', true);
      expect(
        StyleSheet.flatten(screen.getByTestId('diet-screen').props.style),
      ).toEqual(bodyStyle);
      expect(
        StyleSheet.flatten(
          screen.getByTestId('navigation-floating-settings').props.style,
        ),
      ).toEqual(gearPosition);
      expect(within(chrome()).getByTestId('diet-title').parent).toHaveStyle({
        transform: [{ translateY: -180 }],
      });
      await fireEvent.press(within(scroll()).getByTestId('diet-date-previous'));
      await fireEvent.press(
        await within(scroll()).findByTestId('diet-date-today'),
      );
      await waitFor(() =>
        expect(
          within(chrome()).getByTestId('diet-export-select'),
        ).toBeEnabled(),
      );
      await fireEvent.press(within(chrome()).getByTestId('diet-export-select'));
      await fireEvent.press(within(chrome()).getByTestId('diet-export-cancel'));
      fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
      await fireEvent.press(within(chrome()).getByTestId('diet-add'));
      await waitFor(() =>
        expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
      );
    } finally {
      await mount.unmount();
    }
  },
);
