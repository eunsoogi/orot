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
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { reportDietFloatingGeometry } from '../testSupport/reportDietFloatingGeometry';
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

test.each([390, 320, 951, 765, 391])(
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
      await reportDietFloatingGeometry(width);
      await screen.findByTestId('diet-meal-card-' + meal.mealId);
      const scroll = () => screen.getByTestId('active-diet-scroll');
      if (width === 951 || width === 765)
        expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
      const chrome = () =>
        screen.getByTestId('navigation-route-floating-header');
      const gearPosition = StyleSheet.flatten(
        screen.getByTestId('navigation-floating-settings').props.style,
      );
      const region = () =>
        StyleSheet.flatten(
          screen.getByTestId('navigation-content-region').props.style,
        );
      const before = region();
      const height = width === 765 ? 936 : width >= 391 ? 669 : 760;
      await fireEvent(
        screen.getByTestId('navigation-visible-viewport'),
        'layout',
        {
          nativeEvent: { layout: { x: 0, y: 0, width, height } },
        },
      );
      const actualWidth = width - (region().left ?? 0) - (region().right ?? 0);
      const native = View as unknown as {
        prototype: {
          measureLayout: (
            ancestor: HostInstance,
            receive: (
              x: number,
              y: number,
              width: number,
              height: number,
            ) => void,
          ) => void;
        };
      };
      jest
        .spyOn(native.prototype, 'measureLayout')
        .mockImplementation((_owner, read) => read(0, 0, actualWidth, 78));
      await fireEvent(
        within(chrome()).getByTestId('navigation-registered-heading-band'),
        'layout',
        {
          nativeEvent: {
            layout: { x: 0, y: 0, width: actualWidth, height: 78 },
          },
        },
      );
      await fireEvent(
        within(chrome()).getByTestId('navigation-registered-heading-title'),
        'layout',
        {
          nativeEvent: {
            layout: {
              x: 20,
              y: 22,
              width: width === 320 ? 90 : 82,
              height: 43,
            },
          },
        },
      );
      expect(region()).toMatchObject({ top: before.top });
      expect(region().overflow).toBeUndefined();
      const floating = () =>
        screen.getByTestId('navigation-hosted-route-actions');
      if (width === 391) {
        // The blocker removes the existing heading's only safe trailing region.
        // The established dock stays usable rather than adding an in-flow top strip.
        expect(
          screen.queryByTestId('navigation-hosted-route-actions'),
        ).toBeNull();
        expect(screen.getAllByTestId('diet-add')).toHaveLength(1);
        expect(screen.getAllByTestId('diet-export-select')).toHaveLength(1);
        return;
      }
      for (const id of ['diet-add', 'diet-export-select']) {
        expect(within(scroll()).queryByTestId(id)).toBeNull();
        expect(within(floating()).getByTestId(id)).toHaveStyle({
          width: 44,
          height: 44,
        });
      }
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
          within(floating()).getByTestId('diet-export-select'),
        ).toBeEnabled(),
      );
      await fireEvent.press(
        within(floating()).getByTestId('diet-export-select'),
      );
      if (width === 320) {
        const pager = within(floating()).getByTestId(
          'navigation-floating-action-pages',
        );
        const pageWidth = StyleSheet.flatten(pager.props.style).width;
        expect(typeof pageWidth).toBe('number');
        expect(
          screen.queryByTestId('navigation-page-action-overflow'),
        ).toBeNull();
        await fireEvent.scroll(pager, {
          nativeEvent: { contentOffset: { x: 0, y: 0 } },
        });
        expect(within(pager).getByTestId('diet-export-execute')).toBeVisible();
        expect(within(pager).getByTestId('diet-export-cancel')).toBeVisible();
        await fireEvent.scroll(pager, {
          nativeEvent: { contentOffset: { x: pageWidth, y: 0 } },
        });
        expect(within(pager).getByTestId('diet-export-delete')).toBeVisible();
        const hiddenCancel = within(pager).getByTestId('diet-export-cancel', {
          includeHiddenElements: true,
        });
        let page = hiddenCancel.parent;
        while (page && page.props.accessibilityElementsHidden === undefined)
          page = page.parent;
        expect(page).toHaveProp('accessibilityElementsHidden', true);
        await fireEvent.press(hiddenCancel);
        expect(
          within(floating()).getByTestId('navigation-floating-action-pages'),
        ).toBeVisible();
        await fireEvent.scroll(pager, {
          nativeEvent: { contentOffset: { x: 0, y: 0 } },
        });
        expect(within(pager).getByTestId('diet-export-cancel')).toBeVisible();
        expect(region().overflow).toBeUndefined();
      }
      await fireEvent.press(
        within(floating()).getByTestId('diet-export-cancel'),
      );
      fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
      await fireEvent.press(within(floating()).getByTestId('diet-add'));
      await waitFor(() =>
        expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
      );
    } finally {
      await mount.unmount();
    }
  },
);
