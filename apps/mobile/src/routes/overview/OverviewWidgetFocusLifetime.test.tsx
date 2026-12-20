import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { Pressable, Text } from 'react-native';
import { gate } from '../../../test-support/deferred';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import * as measurement from './overviewWidgetGridMeasurement';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';
import {
  choices,
  grip,
  grid,
  layout,
  measureRenderedMarker,
  pointer,
} from './testSupport/overviewWidgetGestureFixture';

let mockRecords: RecordRepository;
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => mockRecords,
  isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
    candidate === mockRecords,
}));

const baseline = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;
const changed = ['steps', 'possibilities', 'bodyMass', 'sleep'] as const;

function routeFocusFixture() {
  let focused = true;
  const listeners = {
    focus: new Set<() => void>(),
    blur: new Set<() => void>(),
  };
  const navigation = {
    isFocused: () => focused,
    addListener(event: keyof typeof listeners, listener: () => void) {
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
  } as never;
  return {
    navigation,
    deliver(next: boolean) {
      focused = next;
      listeners[next ? 'focus' : 'blur'].forEach(listener => listener());
    },
  };
}

test.each([
  'healthy drag',
  'blur without refocus',
  'batched refocus while holding',
  'batched refocus while saving',
] as const)('reordering follows its actual focus lifetime: %s', async mode => {
  const db = await openMigratedMemoryDatabase();
  mockRecords = createRecordRepository(db.database);
  const chartTap = jest.fn();
  const resumePan = jest.fn();
  const content = {};
  const start = pointer(285, 75);
  const destination = pointer(285, 215);
  const markerId = 'overview-widget-insertion-slot';
  const bounds = { x: 10, y: 55, width: 654, height: 332 };
  const deferred = gate();
  const dimension = jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 700, height: 840, scale: 3, fontScale: 1 });
  const scroll = jest
    .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
    .mockReturnValue({
      readViewport: () => ({
        x: 0,
        y: 25,
        width: 700,
        height: 610,
        offset: 0,
        content,
      }),
      beginDragScroll: () => undefined,
      suspendScroll: () => resumePan,
    } as unknown as ReturnType<
      typeof routeScroll.useNavigationRouteScrollPosition
    >);
  const measure = jest
    .spyOn(measurement, 'measureOverviewWidgetGrid')
    .mockImplementation((owner, callback) => {
      if (owner === content) callback(0, 0, 700, 840, 0, 0);
      else if (!measureRenderedMarker(owner, callback, bounds.x, bounds.y))
        callback(0, 0, bounds.width, bounds.height, bounds.x, bounds.y);
    });
  try {
    await saveOverviewWidgetSelection(mockRecords, baseline);
    const write = jest.spyOn(mockRecords, 'transaction');
    const route = routeFocusFixture();
    await render(
      <NavigationContext.Provider value={route.navigation}>
        <OverviewMetricTiles
          choices={choices}
          renderTile={choice => (
            <>
              <OverviewWidgetReorderHeader>
                <Text>{choice}</Text>
              </OverviewWidgetReorderHeader>
              <Pressable
                testID={`simulated-chart-${choice}`}
                onPress={chartTap}
              >
                <Text>Test record</Text>
              </Pressable>
            </>
          )}
        />
      </NavigationContext.Provider>,
    );
    await layout(grid(), bounds.width, bounds.height);
    for (const choice of choices)
      await layout(
        screen.getByTestId(`overview-metric-tile-${choice}`),
        320,
        100,
      );
    const chart = () => screen.getByTestId('simulated-chart-sleep');
    await fireEvent.press(chart());

    if (mode === 'batched refocus while saving') {
      const read = mockRecords.getSyncCheckpoint.bind(mockRecords);
      jest
        .spyOn(mockRecords, 'getSyncCheckpoint')
        .mockImplementationOnce(async key => {
          await deferred.wait;
          return read(key);
        });
    }
    await act(async () => grip().props.onResponderGrant(start));
    await act(async () => grip().props.onResponderMove(destination));
    expect(screen.getByTestId(markerId).props.accessibilityLabel).toBe('3 / 3');
    const drop = () => grip().props.onResponderRelease(destination);
    if (mode === 'batched refocus while saving') {
      await act(async () => drop());
      expect(write).not.toHaveBeenCalled();
    }
    if (mode !== 'healthy drag') {
      await act(async () => {
        route.deliver(false);
        if (mode !== 'blur without refocus') route.deliver(true);
      });
      const markerSurvived = !!screen.queryByTestId(markerId);
      await act(async () => {
        if (mode === 'batched refocus while saving') deferred.release();
        else drop();
      });
      expect({
        markerSurvived,
        order: await loadOverviewWidgetSelection(mockRecords),
        writes: write.mock.calls.length,
      }).toEqual({ markerSurvived: false, order: baseline, writes: 0 });
      if (mode === 'blur without refocus')
        await act(async () => route.deliver(true));
      await act(async () => grip().props.onResponderGrant(start));
      await act(async () => grip().props.onResponderMove(destination));
    }
    await act(async () => {
      drop();
      drop();
    });
    expect(await loadOverviewWidgetSelection(mockRecords)).toEqual(changed);
    expect(write).toHaveBeenCalledTimes(1);
    expect(resumePan).toHaveBeenCalledTimes(mode === 'healthy drag' ? 1 : 2);
    expect(screen.queryByTestId(markerId)).toBeNull();
    await fireEvent.press(chart());
    expect(chartTap).toHaveBeenCalledTimes(2);
  } finally {
    measure.mockRestore();
    scroll.mockRestore();
    dimension.mockRestore();
    db.close();
  }
});
