import { NavigationContext } from '@react-navigation/native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { Pressable, StyleSheet, Text } from 'react-native';
import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import * as measurement from './overviewWidgetGridMeasurement';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';
import {
  grip,
  grid,
  layout,
  pointer,
} from './testSupport/overviewWidgetGestureFixture';

let mockRecords: RecordRepository;
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => mockRecords,
  isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
    candidate === mockRecords,
}));

const widths = { grid: 720, card: 353 };
const origin = { x: 15, y: 80 };
const widgets = ['sleep', 'steps', 'bodyMass'] as const;
const heights = [250, 100, 180];
const initialOrder = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;
const targetOrder = ['steps', 'possibilities', 'bodyMass', 'sleep'] as const;
const markerId = 'overview-widget-insertion-slot';
const dragAt = (x: number, y: number) => pointer(origin.x + x, origin.y + y);

function drawnMarker() {
  return screen.queryByTestId(markerId);
}

function gridHeight() {
  const style = StyleSheet.flatten(grid().props.style);
  if (typeof style?.height !== 'number') throw Error('Grid is not measured.');
  return style.height;
}

test.each([
  'visible tail',
  'other column',
  'unmeasured marker',
  'stationary grip',
  'slow movement from the grip',
  'return to the grip',
] as const)(
  'the rendered insertion slot owns the extended grid drop: %s',
  async mode => {
    const db = await openMigratedMemoryDatabase();
    mockRecords = createRecordRepository(db.database);
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 720, height: 840, scale: 3, fontScale: 1 });
    let frame: FrameRequestCallback | undefined;
    const raf = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation(callback => {
        frame = callback;
        return 1;
      });
    const cancelRaf = jest
      .spyOn(globalThis, 'cancelAnimationFrame')
      .mockImplementation(() => {});
    const release = jest.fn();
    const edge = jest.fn();
    const markerReads = jest.fn();
    const content = {};
    const scroll = jest
      .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
      .mockReturnValue({
        readViewport: () => ({
          x: 0,
          y: 20,
          width: 800,
          height: 650,
          offset: 0,
          content,
        }),
        beginDragScroll: () => ({ edge, release }),
      } as unknown as ReturnType<
        typeof routeScroll.useNavigationRouteScrollPosition
      >);
    const measured = jest
      .spyOn(measurement, 'measureOverviewWidgetGrid')
      .mockImplementation((host, callback) => {
        const node: unknown = host;
        if (node === content) {
          callback(0, 0, 800, 950, 0, 0);
          return;
        }
        const id = (node as { props?: { testID?: string } } | null)?.props
          ?.testID;
        if (id === markerId) {
          const marker = screen.getByTestId(markerId);
          markerReads();
          if (mode === 'unmeasured marker') return;
          const { start, top, width, height } = StyleSheet.flatten(
            marker.props.style,
          );
          callback(start, top, width, height, origin.x + start, origin.y + top);
          return;
        }
        expect(id).toBe('overview-metric-grid');
        callback(0, 0, widths.grid, gridHeight(), origin.x, origin.y);
      });
    const tap = jest.fn();
    try {
      await saveOverviewWidgetSelection(mockRecords, initialOrder);
      const save = jest.spyOn(mockRecords, 'transaction');
      const nav = {
        isFocused: () => true,
        addListener: () => () => {},
      } as never;
      await render(
        <NavigationContext.Provider value={nav}>
          <OverviewMetricTiles
            choices={widgets}
            renderTile={choice => (
              <>
                <OverviewWidgetReorderHeader>
                  <Text>{choice}</Text>
                </OverviewWidgetReorderHeader>
                <Pressable testID={`chart-${choice}`} onPress={tap}>
                  <Text>{choice} chart</Text>
                </Pressable>
              </>
            )}
          />
        </NavigationContext.Provider>,
      );
      await layout(grid(), widths.grid, 296);
      for (const [index, choice] of widgets.entries())
        await layout(
          screen.getByTestId(`overview-metric-tile-${choice}`),
          widths.card,
          heights[index]!,
        );

      expect(gridHeight()).toBe(296);
      await fireEvent.press(screen.getByTestId('chart-sleep'));
      expect(tap).toHaveBeenCalledTimes(1);
      expect(drawnMarker()).toBeNull();
      if (
        mode === 'stationary grip' ||
        mode === 'slow movement from the grip' ||
        mode === 'return to the grip'
      ) {
        const last = () => screen.getByTestId('overview-widget-drag-bodyMass');
        const press = (delta: number) => dragAt(698 - delta, 138);
        const markerTop = () =>
          StyleSheet.flatten(drawnMarker()!.props.style).top;
        await act(async () => last().props.onResponderGrant(press(0)));
        expect(markerTop()).toBe(116);
        await act(async () => frame?.(16));
        expect(markerTop()).toBe(116);
        expect(edge).not.toHaveBeenCalled();
        const moving = mode === 'slow movement from the grip';
        const samples =
          mode === 'return to the grip' ? [9, 0] : moving ? [3, 6, 9] : [];
        for (const delta of samples) {
          await act(async () => last().props.onResponderMove(press(delta)));
          expect(markerTop()).toBe(delta === 9 ? 0 : 116);
        }
        const drop = press(moving ? 9 : 0);
        await act(async () => {
          last().props.onResponderRelease(drop);
          last().props.onResponderRelease(drop);
        });
        await waitFor(async () =>
          expect(await loadOverviewWidgetSelection(mockRecords)).toEqual(
            moving
              ? ['sleep', 'possibilities', 'bodyMass', 'steps']
              : initialOrder,
          ),
        );
        expect(save).toHaveBeenCalledTimes(moving ? 1 : 0);
        expect(release).toHaveBeenCalledTimes(1);
        expect(drawnMarker()).toBeNull();
        return;
      }
      await act(async () => grip().props.onResponderGrant(dragAt(175, 25)));
      await act(async () => grip().props.onResponderMove(dragAt(175, 240)));
      expect(gridHeight()).toBe(366);
      expect(
        StyleSheet.flatten(screen.getByTestId(markerId).props.style),
      ).toMatchObject({
        start: 0,
        top: 116,
        width: widths.card,
        height: 250,
      });
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual(
        initialOrder,
      );
      expect(save).not.toHaveBeenCalled();

      const drop = dragAt(mode === 'other column' ? 550 : 175, 350);
      await act(async () => grip().props.onResponderMove(drop));
      const visibleAtTail = Boolean(drawnMarker());
      const samplesAtTail = markerReads.mock.calls.length;
      await act(async () => {
        grip().props.onResponderRelease(drop);
        grip().props.onResponderRelease(drop);
      });

      await waitFor(async () =>
        expect({
          visibleAtTail,
          order: await loadOverviewWidgetSelection(mockRecords),
          writes: save.mock.calls.length,
        }).toEqual({
          visibleAtTail: mode === 'visible tail',
          order: mode === 'visible tail' ? targetOrder : initialOrder,
          writes: mode === 'visible tail' ? 1 : 0,
        }),
      );
      expect(samplesAtTail).toBe(1);
      expect(release).toHaveBeenCalledTimes(1);
      expect(drawnMarker()).toBeNull();
      expect(tap).toHaveBeenCalledTimes(1);
      save.mockRestore();
    } finally {
      measured.mockRestore();
      scroll.mockRestore();
      dimensions.mockRestore();
      raf.mockRestore();
      cancelRaf.mockRestore();
      db.close();
    }
  },
);
