import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Animated } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { createNavigationController } from '../../navigation/navigationController';
import type { NavigationReservedRegion } from '../../navigation/navigationGeometry';
import { createNavigationRootTabs } from '../../navigation/rootTabs';
import { DietHomeRoute } from '../DietHomeRoute';
import { MealDetailRoute } from '../MealDetailRoute';
import { startMealUndo } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import { saveExportMeal } from './dietExportSupport';
import { DietProviders, dietScreenFixture } from './dietScreenSupport';

const pageIDs = {
  home: ['diet-add', 'diet-export-select'],
  detail: ['diet-meal-export', 'diet-meal-delete'],
} as const;
type Page = keyof typeof pageIDs;
type Side = 'left' | 'right';
type Reading =
  ReturnType<typeof tallReading> | ReturnType<typeof firstShortModal>;

export function tallReading(side: Side) {
  const window = { x: 0, y: 0, width: 669, height: 951 };
  const source = tallModalPresenter(side);
  const reservedRegions: readonly NavigationReservedRegion[] =
    source.reservedRegions;
  return {
    ...source,
    reservedRegions,
    viewportBounds: window,
    windowBounds: window,
    navigationFrame: {
      ...source.navigationFrame,
      x: side === 'left' ? 16 : 605,
    },
    dockedKeyboardFrame: undefined,
  };
}

export function genuineCompact(reading: Reading) {
  return {
    ...reading,
    hasHinge: false,
    attachedRailReceipt: undefined,
    navigationWidth: undefined,
    navigationFrame: undefined,
    navigationSide: undefined,
    dockedKeyboardFrame: undefined,
  };
}

export async function mountRegisteredDietRail(
  page: Page,
  measurement: Reading,
) {
  const ids = pageIDs[page];
  const fixture = await dietScreenFixture('2026-12-07');
  const { mealId } = await saveExportMeal(
    fixture,
    '2026-12-07T03:00:00.000Z',
    1,
  );
  const stored = await fixture.repository.readMeal(mealId);
  if (page === 'detail') fixture.session.update({ openMealId: mealId });
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest
    .spyOn(Animated, 'loop')
    .mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
  jest
    .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
    .mockReturnValue({
      width: measurement.windowBounds.width,
      height: measurement.windowBounds.height,
      fontScale: 1,
      scale: 3,
    });
  const controller = createNavigationController<'main' | 'diet-meal'>('main');
  if (page === 'detail') controller.push('diet-meal');
  const tabs = createNavigationRootTabs('diet', jest.fn());
  function scene(contentKey: 'diet' | 'overview') {
    return (
      <SafeAreaInsetsContext.Provider value={measurement.safeAreaInsets}>
        <NavigationRouteAdapter
          controller={controller}
          rootTabs={route =>
            route.name === 'main' ? { ...tabs, contentKey } : undefined
          }
          compactChrome
        >
          {({ route }) =>
            page === 'detail' && route.name === 'main' ? null : (
              <DietProviders
                repository={fixture.repository}
                session={fixture.session}
              >
                <NavigationRouteScrollView>
                  {page === 'home' ? (
                    <DietHomeRoute actions={fixture.actions} />
                  ) : (
                    <MealDetailRoute actions={fixture.actions} />
                  )}
                </NavigationRouteScrollView>
              </DietProviders>
            )
          }
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>
    );
  }
  const view = await render(scene('diet'));
  const sensor = () => {
    const activeSensor = screen
      .getAllByTestId(modalWindowSensorID, { includeHiddenElements: true })
      .at(-1);
    if (!activeSensor) throw Error('Missing active stock sensor');
    return activeSensor;
  };
  const publish = (nativeEvent: object) =>
    fireEvent(sensor(), 'geometryChange', { nativeEvent });
  const publishBatch = (first: object, second: object) =>
    act(async () => {
      const update = sensor().props.onGeometryChange as (event: {
        nativeEvent: object;
      }) => void;
      update({ nativeEvent: first });
      update({ nativeEvent: second });
    });
  const enqueueNativeExport = (readings: readonly object[]) =>
    act(async () => {
      const dock = screen.getByTestId('navigation-page-action-surface');
      const { railActionOwner, onAction, actions } = dock.props;
      const action = actions.find(
        (value: { testID: string }) => value.testID === 'diet-export-select',
      );
      expect(railActionOwner).toEqual(expect.any(String));
      expect(action).toBeDefined();
      const update = sensor().props.onGeometryChange as (event: {
        nativeEvent: object;
      }) => void;
      for (const nativeEvent of readings) update({ nativeEvent });
      onAction({ nativeEvent: { id: action.id, railActionOwner } });
    });
  const settle = () =>
    screen.findByTestId(
      page === 'home' ? 'diet-meal-card-' + mealId : 'diet-meal-detail-layout',
    );
  const capture = () => {
    const nav = screen.queryByTestId('navigation-right-rail');
    const dock = screen.queryByTestId('navigation-page-action-surface');
    const headers = [
      ...screen.queryAllByTestId('navigation-route-floating-header'),
      ...screen.queryAllByTestId('navigation-top-chrome'),
    ];
    return {
      side: nav?.props.layoutMode ?? null,
      backOnRail: Boolean(nav && within(nav).queryByTestId('navigation-back')),
      hasSeparateBack: screen.queryByTestId('navigation-back') !== null,
      rail: ids.filter(
        id =>
          dock &&
          dock.props.layoutMode === nav?.props.layoutMode &&
          (dock.props.layoutMode === 'left' ||
            dock.props.layoutMode === 'right') &&
          within(dock).queryByTestId(id),
      ),
      top: ids.filter(id =>
        headers.some(header => within(header).queryByTestId(id)),
      ),
      count: ids.map(id => screen.queryAllByTestId(id).length),
    };
  };
  return {
    ids,
    publish,
    publishBatch,
    enqueueNativeExport,
    settle,
    capture,
    offerUndo: async () => {
      const other = await saveExportMeal(
        fixture,
        '2026-12-07T05:00:00.000Z',
        1,
      );
      await act(async () => {
        await fixture.repository.deleteMeal(
          other.mealId,
          '2026-12-07T06:00:00.000Z',
        );
        startMealUndo(fixture.session, fixture.repository, other.mealId);
      });
    },
    changeRoot: () => view.rerender(scene('overview')),
    verifyPreserved: async () =>
      expect(await fixture.repository.readMeal(mealId)).toEqual(stored),
    close: async () => {
      await view.unmount();
      fixture.close();
      jest.restoreAllMocks();
    },
  };
}
