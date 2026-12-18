import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { NavigationContext } from '@react-navigation/native';
import * as measurement from './overviewWidgetGridMeasurement';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { I18nManager, StyleSheet, Text } from 'react-native';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { gate } from '../../../test-support/deferred';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';

let mockRecords: RecordRepository;
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => mockRecords,
  isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
    candidate === mockRecords,
}));
import {
  choices,
  grip,
  grid,
  layout,
  measureRenderedMarker,
  pointer,
} from './testSupport/overviewWidgetGestureFixture';

test.each([
  'grid translated without resizing',
  'stable grid legitimate drop',
  'same stable grid while scrolling',
  'retained dashboard hidden while parent navigation stays focused',
  'storage owner revoked',
  'accessible increment',
  'late release measurement',
  'offset changes during the native sample',
  'view hides during prior storage capture',
  'RTL-equivalent stable drop',
  'native scroll before the JS scroll event',
  'preview changes grid height without moving its origin',
  'grid moves immediately before release',
] as const)('fences the rendered grip through %s', async scenario => {
  const width = 654;
  const db = await openMigratedMemoryDatabase();
  mockRecords = createRecordRepository(db.database);
  const originalOwner = mockRecords;
  const dimensions = jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width, height: 840, scale: 3, fontScale: 1 });
  const content = {};
  let origin = 70;
  let offset = 0;
  let nativeOffset = 0;
  let measuredHeight = 216;
  let delayMeasure = false;
  let invalidateSample = false;
  let lateMeasure: (() => void) | undefined;
  const rtl = jest.replaceProperty(
    I18nManager,
    'isRTL',
    scenario === 'RTL-equivalent stable drop',
  );
  const rtlWidth = I18nManager.isRTL ? width : undefined;
  const x = rtlWidth ? rtlWidth - 160 : 160;
  const storage = gate();
  const edge = jest.fn();
  const release = jest.fn();
  const measured = jest
    .spyOn(measurement, 'measureOverviewWidgetGrid')
    .mockImplementation((host, cb) => {
      if (host === content) {
        cb(0, 0, width, 850, 0, -nativeOffset);
        return;
      }
      const originAtRequest = origin - nativeOffset;
      const measure = () => {
        if (!measureRenderedMarker(host, cb, 0, originAtRequest, rtlWidth))
          cb(0, 0, width, measuredHeight, 0, originAtRequest);
      };
      if (delayMeasure) lateMeasure = measure;
      else measure();
      if (invalidateSample) offset += 1;
    });
  const scroll = jest
    .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
    .mockReturnValue({
      readViewport: () => ({
        x: 0,
        y: 30,
        width,
        height: 650,
        offset,
        content,
      }),
      readOffset: () => offset,
      beginDragScroll: () => ({ edge, release }),
    } as unknown as ReturnType<
      typeof routeScroll.useNavigationRouteScrollPosition
    >);
  let frame: FrameRequestCallback | undefined;
  const raf = jest
    .spyOn(globalThis, 'requestAnimationFrame')
    .mockImplementation(callback => {
      frame = callback;
      return 1;
    });
  const cancelRaf = jest
    .spyOn(globalThis, 'cancelAnimationFrame')
    .mockImplementation(() => {
      frame = undefined;
    });
  const baseline = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;
  const moved = ['steps', 'possibilities', 'bodyMass', 'sleep'] as const;
  const incremented = ['steps', 'possibilities', 'sleep', 'bodyMass'] as const;
  try {
    await saveOverviewWidgetSelection(mockRecords, baseline);
    if (scenario === 'view hides during prior storage capture') {
      mockRecords = {
        ...originalOwner,
        async getSyncCheckpoint(key) {
          await storage.wait;
          return originalOwner.getSyncCheckpoint(key);
        },
      };
    }
    const nav = { isFocused: () => true, addListener: () => () => {} } as never;
    const dashboard = (visible: boolean) => (
      <NavigationContext.Provider value={nav}>
        <ConversationOverviewVisibility.Provider value={visible}>
          <OverviewMetricTiles
            choices={choices}
            renderTile={choice => (
              <OverviewWidgetReorderHeader>
                <Text>{choice}</Text>
              </OverviewWidgetReorderHeader>
            )}
          />
        </ConversationOverviewVisibility.Provider>
      </NavigationContext.Provider>
    );
    const view = await render(dashboard(true));
    await layout(grid(), width, 216);
    for (const choice of choices)
      await layout(
        screen.getByTestId(`overview-metric-tile-${choice}`),
        320,
        100,
      );
    if (scenario === 'accessible increment') {
      await act(async () =>
        grip().props.onAccessibilityAction({
          nativeEvent: { actionName: 'increment' },
        }),
      );
      expect(await loadOverviewWidgetSelection(originalOwner)).toEqual(
        incremented,
      );
      expect(screen.queryByTestId('overview-widget-insertion-slot')).toBeNull();
      return;
    }
    await act(async () => grip().props.onResponderGrant(pointer(x, 115)));
    expect(screen.getByTestId('overview-widget-insertion-slot')).toBeVisible();
    await act(async () => grip().props.onResponderMove(pointer(x, 236)));
    const oldTarget = screen.getByTestId('overview-widget-insertion-slot').props
      .accessibilityLabel;
    expect(
      StyleSheet.flatten(
        screen.getByTestId('overview-widget-insertion-slot').props.style,
      ),
    ).toMatchObject({ start: 0, top: 116 });
    if (scenario === 'grid translated without resizing') origin = 350;
    if (
      scenario ===
      'retained dashboard hidden while parent navigation stays focused'
    )
      await view.rerender(dashboard(false));
    if (scenario === 'storage owner revoked')
      mockRecords = createRecordRepository(db.database);
    const scrolled =
      scenario === 'same stable grid while scrolling' ||
      scenario === 'native scroll before the JS scroll event';
    if (scrolled) nativeOffset = 94;
    if (scenario === 'same stable grid while scrolling') offset = nativeOffset;
    if (scenario === 'preview changes grid height without moving its origin')
      measuredHeight = 240;
    const dropY = scrolled ? 142 : 236;
    await act(async () => grip().props.onResponderMove(pointer(x, dropY)));
    await act(async () => frame?.(0));
    const during = screen.queryByTestId('overview-widget-insertion-slot')?.props
      .accessibilityLabel;
    if (scenario === 'grid moves immediately before release') origin = 350;
    delayMeasure = scenario === 'late release measurement';
    invalidateSample = scenario === 'offset changes during the native sample';
    await act(async () => grip().props.onResponderRelease(pointer(x, dropY)));
    if (scenario === 'view hides during prior storage capture') {
      await view.rerender(dashboard(false));
      await act(async () => storage.release());
    }
    if (delayMeasure) {
      await act(async () => lateMeasure?.());
      delayMeasure = false;
      await act(async () => grip().props.onResponderGrant(pointer(x, 115)));
      expect(
        screen.getByTestId('overview-widget-insertion-slot'),
      ).toBeVisible();
      await act(async () => grip().props.onResponderTerminate());
    }
    expect(screen.queryByTestId('overview-widget-insertion-slot')).toBeNull();
    expect(release).toHaveBeenCalledTimes(
      scenario === 'late release measurement' ? 2 : 1,
    );
    const invalidVisible =
      scenario === 'grid translated without resizing' ||
      scenario ===
        'retained dashboard hidden while parent navigation stays focused';
    await waitFor(async () =>
      expect({
        stillShowsPriorSlot: during === oldTarget,
        persisted: await loadOverviewWidgetSelection(originalOwner),
      }).toEqual({
        stillShowsPriorSlot: !invalidVisible,
        persisted:
          invalidVisible ||
          [
            'storage owner revoked',
            'late release measurement',
            'offset changes during the native sample',
            'view hides during prior storage capture',
            'grid moves immediately before release',
          ].includes(scenario)
            ? baseline
            : moved,
      }),
    );
  } finally {
    scroll.mockRestore();
    raf.mockRestore();
    cancelRaf.mockRestore();
    rtl.restore();
    dimensions.mockRestore();
    measured.mockRestore();
    db.close();
  }
});
