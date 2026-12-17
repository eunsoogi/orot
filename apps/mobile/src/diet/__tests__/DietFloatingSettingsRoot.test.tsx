import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import '../testSupport/mockMealSessionDate';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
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

test.each([
  { width: 390, fontScale: 1, stacked: false },
  { width: 320, fontScale: 2.4, stacked: true },
])(
  'keeps the Diet viewport fixed and controls reachable at $width pt / $fontScale text scale',
  async ({ width, fontScale, stacked }) => {
    jest
      .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width, height: 760, fontScale, scale: 3 });
    const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
    const controller = createNavigationController('main');
    const rootTabs = createNavigationRootTabs('diet', jest.fn());
    const home = (gear: boolean) => (
      <SafeAreaInsetsContext.Provider
        value={{ top: 59, bottom: 34, left: 0, right: 0 }}
      >
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          surface={NavigationGlassFallbackSurface}
          rootTabs={() => (gear ? rootTabs : undefined)}
        >
          {() => (
            <DietProviders
              repository={fixture.repository}
              session={fixture.session}
            >
              <DietHomeRoute actions={fixture.actions} />
            </DietProviders>
          )}
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>
    );
    const app = await render(home(false));
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          windowBounds: { x: 0, y: 0, width, height: 760 },
          safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
          reservedRegionsSupported: false,
          reservedRegions: [],
          hasHinge: false,
        },
      },
    );
    await screen.findByTestId('diet-meal-card-' + meal.mealId);
    const region = () =>
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      );
    const before = region();
    expect(screen.queryByTestId('navigation-tab-settings')).toBeNull();
    await app.rerender(home(true));
    expect(region()).toEqual(before);
    expect(screen.getAllByTestId('navigation-tab-settings')).toHaveLength(1);
    expect(screen.getByTestId('diet-title')).toHaveTextContent('식단');
    const headerActions = () => screen.getByTestId('diet-home-title-actions');
    const expectReachable = (id: string) => {
      expect(screen.getByTestId(id)).toHaveStyle({ width: 44, height: 44 });
      expect(screen.getByTestId(id)).toBeVisible();
    };
    expect(headerActions()).toHaveStyle(
      stacked
        ? { flexWrap: 'wrap', alignSelf: 'flex-end' }
        : { position: 'absolute', end: 72 },
    );
    expect(screen.getByTestId('diet-home-title-row')).toHaveStyle({
      paddingEnd: stacked ? 72 : 228,
    });
    expectReachable('diet-add');
    expectReachable('diet-export-select');
    await waitFor(() =>
      expect(screen.getByTestId('diet-export-select')).toBeEnabled(),
    );
    await fireEvent.press(screen.getByTestId('diet-export-select'));
    expectReachable('diet-export-cancel');
    expectReachable('diet-export-execute');
    expect(screen.queryByTestId('diet-add')).toBeNull();
    expect(region()).toEqual(before);
    await fireEvent.press(screen.getByTestId('diet-meal-card-' + meal.mealId));
    expect(screen.getByTestId('diet-export-execute')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('diet-export-cancel'));
    expectReachable('diet-add');
    fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
    await fireEvent.press(screen.getByTestId('diet-add'));
    await waitFor(() =>
      expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
    );
  },
);
