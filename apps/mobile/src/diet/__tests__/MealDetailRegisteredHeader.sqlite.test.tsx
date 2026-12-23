import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealPrompts';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Animated, StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { confirmMealDeletion } from '../dietPrompts';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

const windowBounds = { x: 0, y: 0, width: 390, height: 768 };
const insets = { top: 59, right: 0, bottom: 34, left: 0 };
const headerBand = { x: 0, y: 0, width: 390, height: 90 };

type HostMeasurement = (
  ancestor: HostInstance,
  receive: (x: number, y: number, width: number, height: number) => void,
) => void;

test('opening a saved meal keeps its body still while Share and Delete wait for the actual heading', async () => {
  const fixture = await dietScreenFixture('2026-12-07');
  const meal = await saveExportMeal(fixture, '2026-12-07T03:34:10.000Z', 2);
  fixture.session.update({ openMealId: meal.mealId });
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  const confirmDelete = jest.mocked(confirmMealDeletion);
  confirmDelete.mockClear().mockResolvedValue(false);
  const read = fixture.repository.readMeal.bind(fixture.repository);
  let releaseRead!: () => void;
  const pendingRead = new Promise<void>(resolve => {
    releaseRead = resolve;
  });
  const readSpy = jest
    .spyOn(fixture.repository, 'readMeal')
    .mockImplementationOnce(async id => {
      await pendingRead;
      return read(id);
    });
  const host = View as unknown as {
    prototype: { measureLayout: HostMeasurement };
  };
  const measure = jest
    .spyOn(host.prototype, 'measureLayout')
    .mockImplementation((_ancestor, receive) =>
      receive(headerBand.x, headerBand.y, headerBand.width, headerBand.height),
    );
  // The host renderer has no UIKit view for the decorative skeleton's opacity.
  // Keep the real loader, route, callbacks and SQLite flows in this geometry test.
  const pulse = jest.spyOn(Animated, 'loop').mockReturnValue({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  });
  const controller = createNavigationController('diet-meal');
  const region = () => screen.getByTestId('navigation-content-region');
  const view = await render(
    <SafeAreaInsetsContext.Provider value={insets}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        scrollable
        surface={NavigationGlassFallbackSurface}
      >
        {() => (
          <DietProviders
            repository={fixture.repository}
            session={fixture.session}
          >
            <MealDetailRoute actions={fixture.actions} />
          </DietProviders>
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          hasHinge: false,
          windowBounds,
          safeAreaInsets: insets,
          reservedRegionsSupported: true,
          reservedRegions: [],
          navigationSide: 'bottom',
        },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      { nativeEvent: { layout: windowBounds } },
    );
    expect(screen.getByTestId('diet-meal-loading')).toBeVisible();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const originalBody = StyleSheet.flatten(region().props.style);
    await act(async () => {
      releaseRead();
      await pendingRead;
    });
    await screen.findByTestId('diet-meal-detail-layout');
    // Persisted actions can register before UIKit publishes its heading frame.
    // This is the first usable detail frame, not only the final hosted state.
    expect(StyleSheet.flatten(region().props.style)).toEqual(originalBody);
    expect(screen.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    expect(screen.getAllByTestId('diet-meal-export')).toHaveLength(1);
    expect(screen.getAllByTestId('diet-meal-delete')).toHaveLength(1);
    const pending = screen.getByTestId('navigation-direct-pending-dock');
    const staleDelete =
      within(pending).getByTestId('diet-meal-delete').props.onPress;
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-band'),
      'layout',
      { nativeEvent: { layout: headerBand } },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-title'),
      'layout',
      { nativeEvent: { layout: { x: 20, y: 24, width: 140, height: 42 } } },
    );

    const overlay = screen.getByTestId('navigation-hosted-route-actions');
    expect(StyleSheet.flatten(region().props.style)).toEqual(originalBody);
    expect(screen.getAllByTestId('diet-meal-title')).toHaveLength(1);
    for (const action of ['diet-meal-export', 'diet-meal-delete']) {
      expect(within(overlay).getByTestId(action)).toHaveStyle({
        width: 44,
        height: 44,
      });
      expect(screen.getAllByTestId(action)).toHaveLength(1);
    }
    expect(screen.queryByTestId('navigation-direct-pending-dock')).toBeNull();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    const scroll = screen.getByTestId('navigation-route-scroll');
    const actionFrame = StyleSheet.flatten(overlay.props.style);
    await fireEvent.scroll(scroll, {
      nativeEvent: {
        contentOffset: { x: 0, y: 180 },
        contentSize: { width: 390, height: 1200 },
        layoutMeasurement: { width: 390, height: 650 },
      },
    });
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-hosted-route-actions').props.style,
      ),
    ).toEqual(actionFrame);
    expect(staleDelete).toEqual(expect.any(Function));
    await act(async () => staleDelete());
    expect(confirmDelete).not.toHaveBeenCalled();
    await fireEvent.press(within(overlay).getByTestId('diet-meal-delete'));
    expect(confirmDelete).toHaveBeenCalledTimes(1);
    expect(await read(meal.mealId)).not.toBeNull();
    await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
    expect(screen.getByTestId('diet-meal-time-cancel')).toBeVisible();
    await fireEvent.press(screen.getByTestId('diet-meal-time-cancel'));
    expect(StyleSheet.flatten(region().props.style)).toEqual(originalBody);
    expect(await read(meal.mealId)).not.toBeNull();
  } finally {
    releaseRead();
    pulse.mockRestore();
    measure.mockRestore();
    readSpy.mockRestore();
    await view.unmount();
    fixture.close();
  }
});
