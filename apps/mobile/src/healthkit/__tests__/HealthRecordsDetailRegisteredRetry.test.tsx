import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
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
const band = { x: 0, y: 0, width: 390, height: 80 };
const titleID = 'health-records-detail-title';
const bandID = 'navigation-registered-heading-band';
const retryID = 'health-records-detail-retry';
const listID = 'health-records-detail-scroll';
const hostedID = 'navigation-hosted-route-actions';
const cursor = {
  id: 'synthetic-next-page',
  effectiveAt: '2026-01-06T12:00:00.000Z',
};
type Category = 'blood_pressure' | 'medications';
type Measure = (
  ancestor: HostInstance,
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
const regionStyle = () =>
  StyleSheet.flatten(
    screen.getByTestId('navigation-content-region').props.style,
  );
afterEach(() => jest.restoreAllMocks());
async function mount(category: Category, nextPage = false) {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, read) => read(0, 0, band.width, band.height));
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
async function admitTitle(width: number) {
  const measure = (id: string, layout: typeof frame) =>
    fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout } });
  await measure('navigation-visible-viewport', frame);
  await measure(bandID, band);
  await measure('navigation-registered-heading-title', {
    x: 20,
    y: 24,
    width,
    height: 42,
  });
}

const categories = ['blood_pressure', 'medications'] as const;

test.each(categories)(
  'initial %s Retry uses one measured title lane without moving its list or period controls',
  async category => {
    const h = await mount(category);
    await report();
    await screen.findByTestId(retryID);
    expect(regionStyle().top).toBe(59);
    expect(screen.queryByTestId(hostedID)).toBeNull();
    const pending = within(
      screen.getByTestId('navigation-direct-pending-dock'),
    );
    expect(pending.getByTestId(retryID)).toBeVisible();
    const list = screen.getByTestId(listID);
    await admitTitle(140);
    expect(regionStyle().top).toBe(59);
    expect(screen.getAllByTestId(titleID)).toHaveLength(1);
    const retry = within(screen.getByTestId(hostedID)).getByTestId(retryID);
    expect(screen.getAllByTestId(retryID)).toHaveLength(1);
    expect(retry).toHaveStyle({ width: 44, height: 44 });
    expect(within(list).queryByTestId(retryID)).toBeNull();
    expect(within(list).queryByTestId(titleID)).toBeNull();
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
  'an unfit %s title leaves one accessible fallback Retry',
  async category => {
    const h = await mount(category);
    await report();
    await admitTitle(348);
    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(regionStyle().top).toBe(59);
    expect(screen.getAllByTestId(retryID)).toHaveLength(1);
    expect(
      within(screen.getByTestId(listID)).queryByTestId(retryID),
    ).toBeNull();
    await fireEvent.press(
      within(screen.getByTestId('navigation-direct-pending-dock')).getByTestId(
        retryID,
      ),
    );
    expect(
      await screen.findByTestId('health-records-detail-empty'),
    ).toBeVisible();
    expect(h.load).toHaveBeenCalledTimes(2);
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
    expect(screen.queryByTestId(bandID)).toBeNull();
    expect(regionStyle().top).toBe(59);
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
    expect(screen.queryByTestId(bandID)).toBeNull();
    const dock = screen.getByTestId('navigation-page-action-surface');
    expect(dock).toHaveProp('layoutMode', side);
    await fireEvent.press(within(dock).getByTestId(retryID));
    expect(h.load).toHaveBeenCalledTimes(2);
  },
);
