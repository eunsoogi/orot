import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { HealthObservationPageLoader } from '@orot/storage';
import { StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { createNavigationController } from '../../navigation/navigationController';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { attached } from '../../navigation/testSupport/physicalRailHarness';
import { HealthRecordsRoute } from '../../routes/HealthRecordsRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { loadEmptyHealthRecordsMedicationData } from '../healthRecordsMedicationLibrary';

const ordinary = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const band = { x: 0, y: 0, width: 390, height: 82 };
const importID = 'health-records-open-health-import';
const listID = 'health-records-scroll';
const titleID = 'health-records-title';
const overlayID = 'navigation-hosted-route-actions';
const fixturePage = { records: [], nextCursor: null };
type Measure = (
  ancestor: HostInstance,
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
const regionStyle = () =>
  StyleSheet.flatten(
    screen.getByTestId('navigation-content-region').props.style,
  );

afterEach(() => jest.restoreAllMocks());

async function mount(
  options: { failFirst?: boolean; nativeToolbar?: boolean } = {},
) {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) =>
      receive(0, 0, band.width, band.height),
    );
  const controller =
    createNavigationController<AppNavigationRoute>('health-records');
  let fails = options.failFirst;
  const loadObservations = jest.fn<
    ReturnType<HealthObservationPageLoader>,
    Parameters<HealthObservationPageLoader>
  >(async (_cursor, request) => {
    if (fails && request?.category === 'blood_pressure') {
      fails = false;
      throw new Error('Synthetic unavailable page');
    }
    return fixturePage;
  });
  const onSelectionChange = jest.fn();
  await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner={appContentLayoutOwner}
        surface={
          options.nativeToolbar ? undefined : NavigationGlassFallbackSurface
        }
      >
        {actions =>
          actions.route.name === 'health-records' ? (
            <HealthRecordsRoute
              actions={actions}
              route="health-records"
              selection={null}
              loadObservations={loadObservations}
              loadMedicationData={loadEmptyHealthRecordsMedicationData}
              onSelectionChange={onSelectionChange}
            />
          ) : (
            <View testID={actions.route.name} />
          )
        }
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  await screen.findByTestId(listID);
  return { controller, loadObservations, onSelectionChange };
}

async function report(
  nativeEvent: object = {
    hasHinge: false,
    navigationSide: 'bottom',
    reservedRegionsSupported: true,
    reservedRegions: [],
    windowBounds: ordinary,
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

async function measuredTitle(width = 132) {
  await fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
    nativeEvent: { layout: ordinary },
  });
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-band'),
    'layout',
    {
      nativeEvent: { layout: band },
    },
  );
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-title'),
    'layout',
    {
      nativeEvent: { layout: { x: 20, y: 24, width, height: 42 } },
    },
  );
}

test('health library reuses one real title band; scroll and filtering do not reflow or reload its list', async () => {
  const { loadObservations, controller } = await mount();
  await report();
  expect(regionStyle().top).toBe(59);
  expect(
    within(screen.getByTestId('navigation-direct-pending-dock')).getByTestId(
      importID,
    ),
  ).toBeVisible();
  await measuredTitle();
  const overlay = within(screen.getByTestId(overlayID));
  const list = screen.getByTestId(listID);
  expect(regionStyle().top).toBe(59);
  expect(regionStyle().overflow).toBeUndefined();
  expect(screen.getAllByTestId(titleID)).toHaveLength(1);
  expect(screen.getAllByTestId(importID)).toHaveLength(1);
  expect(within(list).queryByTestId(titleID)).toBeNull();
  expect(within(list).queryByTestId(importID)).toBeNull();
  expect(overlay.getByTestId(importID)).toHaveStyle({ width: 44, height: 44 });
  expect(
    StyleSheet.flatten(list.props.contentContainerStyle).paddingTop ?? 0,
  ).toBe(0);
  const first = within(list).getByTestId(
    'health-record-category-blood_pressure',
  );
  const firstStyle = StyleSheet.flatten(first.props.style);
  const reads = loadObservations.mock.calls.length;
  const scrollHeight = regionStyle();
  const title = screen.getByTestId(titleID);
  const titleClip = title.parent?.parent;
  expect(titleClip).toBeDefined();
  await fireEvent(titleClip!, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 132, height: 42 } },
  });
  await fireEvent.scroll(list, {
    nativeEvent: {
      contentOffset: { x: 0, y: 220 },
      contentSize: { width: 390, height: 1000 },
      layoutMeasurement: { width: 390, height: 600 },
    },
  });
  expect(screen.queryByTestId(titleID)).toBeNull();
  expect(
    screen.getAllByTestId(titleID, { includeHiddenElements: true }),
  ).toHaveLength(1);
  expect(screen.getByTestId(listID)).toBe(list);
  expect(regionStyle()).toEqual(scrollHeight);
  expect(StyleSheet.flatten(first.props.style)).toEqual(firstStyle);
  const heart = within(list).getByTestId('health-record-filter-heart_rate');
  await fireEvent.press(heart);
  expect(heart.props.accessibilityState.selected).toBe(true);
  expect(
    within(list).getByTestId('health-record-category-heart_rate'),
  ).toBeVisible();
  expect(loadObservations).toHaveBeenCalledTimes(reads);
  await fireEvent.press(overlay.getByTestId(importID));
  expect(controller.getSnapshot().currentRoute.name).toBe('settings-privacy');
  expect(screen.getByTestId('settings-privacy')).toBeVisible();
  expect(screen.queryByTestId(importID)).toBeNull();
});

test('a verified title with no safe room keeps the existing fallback and whole-list retry', async () => {
  const { loadObservations, controller, onSelectionChange } = await mount({
    failFirst: true,
  });
  await report();
  expect(await screen.findByTestId('health-records-error')).toBeVisible();
  await measuredTitle(348);
  expect(screen.queryByTestId(overlayID)).toBeNull();
  expect(regionStyle().top).toBe(59);
  const pending = within(screen.getByTestId('navigation-direct-pending-dock'));
  expect(pending.getByTestId(importID)).toBeVisible();
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  await fireEvent.press(pending.getByTestId('health-records-retry'));
  expect(screen.queryByTestId('health-records-error')).toBeNull();
  expect(
    loadObservations.mock.calls.filter(
      ([, request]) => request?.category === 'blood_pressure',
    ),
  ).toHaveLength(2);
  await fireEvent.press(
    screen.getByTestId('health-record-open-detail-blood_pressure'),
  );
  expect(controller.getSnapshot().currentRoute.name).toBe(
    'health-records-detail',
  );
  expect(onSelectionChange).toHaveBeenCalledWith({
    category: 'blood_pressure',
    period: 'month',
  });
});

test.each([
  ['left', leftSplitGeometry],
  ['right', openGeometry],
] as const)(
  'keeps the list-owned title for a real %s sidebar',
  async (side, frame) => {
    await mount({ nativeToolbar: true });
    await report(attached(side, frame));
    expect(screen.getByTestId('navigation-right-rail')).toHaveProp(
      'layoutMode',
      side,
    );
    expect(screen.queryByTestId('navigation-route-floating-header')).toBeNull();
    expect(screen.queryByTestId(overlayID)).toBeNull();
    expect(
      within(screen.getByTestId(listID)).getByTestId(titleID),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('navigation-page-action-surface')).getByTestId(
        importID,
      ),
    ).toBeVisible();
  },
);
