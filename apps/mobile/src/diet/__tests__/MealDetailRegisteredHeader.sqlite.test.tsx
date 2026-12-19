import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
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

test('opening a saved meal adds Share and Delete without introducing a second body strip', async () => {
  const fixture = await dietScreenFixture('2026-12-07');
  const meal = await saveExportMeal(fixture, '2026-12-07T03:34:10.000Z', 2);
  fixture.session.update({ openMealId: meal.mealId });
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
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
    expect(screen.getByTestId('diet-meal-loading')).toBeVisible();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const originalBody = StyleSheet.flatten(region().props.style);
    await act(async () => {
      releaseRead();
      await pendingRead;
    });
    await screen.findByTestId('diet-meal-detail-layout');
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
    await fireEvent.press(screen.getByTestId('diet-meal-time-edit'));
    expect(screen.getByTestId('diet-meal-time-cancel')).toBeVisible();
    await fireEvent.press(screen.getByTestId('diet-meal-time-cancel'));
    expect(StyleSheet.flatten(region().props.style)).toEqual(originalBody);
    expect(await read(meal.mealId)).not.toBeNull();
  } finally {
    releaseRead();
    measure.mockRestore();
    readSpy.mockRestore();
    await view.unmount();
    fixture.close();
  }
});
