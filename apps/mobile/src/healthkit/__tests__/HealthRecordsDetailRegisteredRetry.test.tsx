import '../../layout/testSupport/ordinaryTextSize';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import {
  expectNoBand,
  shellTopFrames,
} from '../../layout/testSupport/topActionFrames';
import { HealthRecordsRoute } from '../../routes/HealthRecordsRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { attached } from '../../navigation/testSupport/physicalRailHarness';

const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const titleID = 'health-records-detail-title';
const retryID = 'health-records-detail-retry';
const listID = 'health-records-detail-scroll';
const hostedID = 'navigation-floating-actions';
const cursor = {
  id: 'synthetic-next-page',
  effectiveAt: '2026-01-06T12:00:00.000Z',
};
type Category = 'blood_pressure' | 'medications';
type Measure = (
  ancestor: HostInstance,
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
afterEach(() => jest.restoreAllMocks());

async function mount(category: Category, nextPage = false) {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, read) => read(20, 83, 140, 42));
  const controller =
    createNavigationController<AppNavigationRoute>('health-records');
  controller.push('health-records-detail');
  const onSelectionChange = jest.fn();
  const load = <T extends { nextCursor: null }>(empty: T) => {
    const loader = jest.fn().mockResolvedValue(empty);
    if (nextPage)
      loader.mockResolvedValueOnce({ ...empty, nextCursor: cursor });
    return loader.mockRejectedValueOnce(new Error('Synthetic page error'));
  };
  const observations = load({ records: [], nextCursor: null });
  const medications = load({
    definitions: [],
    doseEvents: [],
    nextCursor: null,
  });
  await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner={appContentLayoutOwner}
      >
        {actions =>
          actions.route.name === 'health-records-detail' ? (
            <HealthRecordsRoute
              actions={actions}
              route="health-records-detail"
              selection={{ category, period: 'month' }}
              loadObservations={observations}
              loadMedicationData={medications}
              onSelectionChange={onSelectionChange}
            />
          ) : (
            <View testID="health-details-owner-exit" />
          )
        }
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  return {
    controller,
    observations,
    medications,
    onSelectionChange,
    load: category === 'medications' ? medications : observations,
  };
}

async function report(
  nativeEvent: object = {
    hasHinge: false,
    navigationSide: 'bottom',
    reservedRegionsSupported: true,
    reservedRegions: [],
    windowBounds: frame,
    safeAreaInsets: safe,
  },
) {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent },
  );
}

const categories = ['blood_pressure', 'medications'] as const;

test.each(categories)(
  'initial %s Retry floats over the list, its title and period controls',
  async category => {
    const h = await mount(category);
    await report();
    expect(await screen.findByTestId(retryID)).toBeVisible();
    const list = screen.getByTestId(listID);
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      { nativeEvent: { layout: frame } },
    );
    expectNoBand(59);
    expect(shellTopFrames(390)).toEqual({ [retryID]: [326, 82, 44, 44] });
    expect(screen.getAllByTestId(titleID)).toHaveLength(1);
    const retry = within(screen.getByTestId(hostedID)).getByTestId(retryID);
    expect(screen.getAllByTestId(retryID)).toHaveLength(1);
    expect(retry).toHaveStyle({ width: 44, height: 44 });
    expect(within(list).queryByTestId(retryID)).toBeNull();
    expect(within(list).getByTestId(titleID)).toBeVisible();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    await fireEvent.press(within(list).getByTestId('health-record-period-all'));
    expect(h.onSelectionChange).toHaveBeenCalledWith({
      category,
      period: 'all',
    });
    const originalRequest = h.load.mock.calls[0];
    await fireEvent.press(retry);
    expect(
      await screen.findByTestId('health-records-detail-empty'),
    ).toBeVisible();
    expect(h.load).toHaveBeenCalledTimes(2);
    expect(h.load.mock.calls[1]).toEqual(originalRequest);
    expect(screen.getByTestId(listID)).toBe(list);
    expect(within(list).getByTestId(titleID)).toBeVisible();
    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(screen.queryByTestId(retryID)).toBeNull();
    expect(
      within(list).getByTestId('health-record-period-month'),
    ).toBeSelected();
    await act(async () => {
      await h.controller.requestBack();
    });
    expect(screen.getByTestId('health-details-owner-exit')).toBeVisible();
  },
);

test.each(categories)(
  'pagination Retry for %s never becomes a route title action',
  async category => {
    const h = await mount(category, true);
    await report();
    const list = screen.getByTestId(listID);
    expect(within(list).getByTestId(titleID)).toBeVisible();
    const moreID =
      category === 'medications'
        ? 'health-records-detail-more'
        : 'health-records-load-older';
    await fireEvent.press(within(list).getByTestId(moreID));
    expect(within(list).getByTestId(retryID)).toBeVisible();
    expectNoBand(59);
    await fireEvent.press(within(list).getByTestId(retryID));
    expect(h.load).toHaveBeenCalledTimes(3);
    if (category === 'medications') {
      expect(h.medications).toHaveBeenLastCalledWith(
        expect.objectContaining({ cursor }),
      );
    } else {
      expect(h.observations).toHaveBeenLastCalledWith(
        cursor,
        expect.objectContaining({ category }),
      );
    }
  },
);

test.each([
  ['left', 'blood_pressure', leftSplitGeometry],
  ['right', 'medications', openGeometry],
] as const)(
  'initial %s sidebar Retry leaves the %s list header owned locally',
  async (side, category, geometry) => {
    const h = await mount(category);
    await report(attached(side, geometry));
    expect(screen.getByTestId('navigation-right-rail')).toHaveProp(
      'layoutMode',
      side,
    );
    expect(
      within(screen.getByTestId(listID)).getByTestId(titleID),
    ).toBeVisible();
    const dock = screen.getByTestId('navigation-page-action-surface');
    expect(dock).toHaveProp('layoutMode', side);
    await fireEvent.press(within(dock).getByTestId(retryID));
    expect(h.load).toHaveBeenCalledTimes(2);
  },
);
