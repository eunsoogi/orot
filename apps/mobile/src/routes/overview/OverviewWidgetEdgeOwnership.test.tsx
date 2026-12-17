import { NavigationContext } from '@react-navigation/native';
import { act, render, screen } from '@testing-library/react-native';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { StyleSheet, Text } from 'react-native';
import { createRouteDragScroll } from '../../navigation/createRouteDragScroll';
import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { resolveOverviewMetricGridLayout } from './overviewMetricLayout';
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
  pointer,
} from './testSupport/overviewWidgetGestureFixture';

let mockRecords: RecordRepository;
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => mockRecords,
  isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
    candidate === mockRecords,
}));

const gridWidth = 720;
const { cardWidth } = resolveOverviewMetricGridLayout(
  gridWidth,
  choices.length,
  1,
);
const origin = { x: 15, y: 80 };
const heights = [250, 100, 180];
const initialOrder = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;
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
  ['inside bottom edge, below grid', 175, 665, 800, 'now', true],
  ['outside the right edge', 801, 665, 800, 'now', false],
  ['outside the left edge', -1, 665, 800, 'now', false],
  ['reserved right gutter', 760, 665, 800, 'reenter', false],
  ['reserved left gutter', 10, 665, 800, 'now', false],
  ['inside grid, outside viewport', 675, 665, 650, 'now', false],
  ['outside the bottom edge', 175, 671, 800, 'now', false],
  ['owning navigation blurred', 175, 665, 800, 'blur', false],
  ['same pointer after delay', 175, 665, 800, 'late', true],
  ['gutter entered before reply', 175, 665, 800, 'late gutter', false],
  ['grid moved before reply', 175, 665, 800, 'late translate', false],
  ['content narrowed before reply', 175, 665, 800, 'late content', false],
  ['cancelled before reply', 175, 665, 800, 'late cancel', false],
] as const)(
  'native edge scrolling stays in the owned horizontal lane: %s',
  async (_mode, x, y, viewportWidth, phase, allow) => {
    if (typeof cardWidth !== 'number') throw Error('Missing two-column size.');
    const db = await openMigratedMemoryDatabase();
    mockRecords = createRecordRepository(db.database);
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 720, height: 840, scale: 3, fontScale: 1 });
    let activeFrame: FrameRequestCallback | undefined;
    const raf = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation(frame => {
        activeFrame = frame;
        return 1;
      });
    const cancelRaf = jest
      .spyOn(globalThis, 'cancelAnimationFrame')
      .mockImplementation(() => {});
    const scrollTo = jest.fn();
    const deferScroll = phase.startsWith('late');
    let pendingContentCheck: (() => void) | undefined;
    let gridX = origin.x;
    let contentWidth = 800;
    let focused = true;
    let isLeaseCurrent = false;
    const content = {
      measure(
        callback: (x: number, y: number, width: number, height: number) => void,
      ) {
        const reply = () => callback(0, 0, contentWidth, 950);
        if (deferScroll) pendingContentCheck = reply;
        else reply();
      },
    };
    const readViewport = () => ({
      x: 0,
      y: 20,
      width: viewportWidth,
      height: 650,
      offset: 0,
      content,
    });
    const compatibleViewport = readViewport as unknown as Parameters<
      typeof createRouteDragScroll
    >[1];
    const release = jest.fn(() => {
      isLeaseCurrent = false;
    });
    const scroll = jest
      .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
      .mockReturnValue({
        readViewport,
        beginDragScroll: () => {
          isLeaseCurrent = true;
          return {
            edge: createRouteDragScroll(
              () => isLeaseCurrent,
              compatibleViewport,
              scrollTo,
            ),
            release,
          };
        },
      } as unknown as ReturnType<
        typeof routeScroll.useNavigationRouteScrollPosition
      >);
    const measured = jest
      .spyOn(measurement, 'measureOverviewWidgetGrid')
      .mockImplementation((host, callback) => {
        if (host === (content as unknown)) {
          callback(0, 0, contentWidth, 950, 0, 0);
          return;
        }
        const id = (host as unknown as { props?: { testID?: string } } | null)
          ?.props?.testID;
        if (id === markerId) {
          const { start, top, width, height } = StyleSheet.flatten(
            screen.getByTestId(markerId).props.style,
          );
          callback(start, top, width, height, gridX + start, origin.y + top);
          return;
        }
        expect(id).toBe('overview-metric-grid');
        callback(0, 0, gridWidth, gridHeight(), gridX, origin.y);
      });
    try {
      await saveOverviewWidgetSelection(mockRecords, initialOrder);
      const save = jest.spyOn(mockRecords, 'transaction');
      const nav = {
        isFocused: () => focused,
        addListener: () => () => {},
      } as never;
      await render(
        <NavigationContext.Provider value={nav}>
          <OverviewMetricTiles
            choices={choices}
            renderTile={choice => (
              <OverviewWidgetReorderHeader>
                <Text>{choice}</Text>
              </OverviewWidgetReorderHeader>
            )}
          />
        </NavigationContext.Provider>,
      );
      await layout(grid(), gridWidth, 296);
      for (const [index, choice] of choices.entries())
        await layout(
          screen.getByTestId(`overview-metric-tile-${choice}`),
          cardWidth,
          heights[index]!,
        );
      await act(async () => grip().props.onResponderGrant(dragAt(175, 25)));
      expect(drawnMarker()).not.toBeNull();
      await act(async () => grip().props.onResponderMove(pointer(x, y)));
      expect(drawnMarker()).toBeNull();
      expect(scrollTo).not.toHaveBeenCalled();
      focused = phase !== 'blur';
      await act(async () => activeFrame?.(1));
      if (deferScroll) {
        expect(scrollTo).not.toHaveBeenCalled();
        expect(pendingContentCheck).toBeDefined();
        if (phase === 'late gutter') {
          await act(async () => grip().props.onResponderMove(pointer(760, y)));
        } else if (phase === 'late translate') {
          gridX += 35;
        } else if (phase === 'late content') {
          contentWidth = 100;
        } else if (phase === 'late cancel') {
          await act(async () => grip().props.onResponderTerminate());
        }
        await act(async () => pendingContentCheck?.());
      }
      const observedEdgeCalls = scrollTo.mock.calls.map(args => args[0]);
      if (phase === 'reenter') {
        // A gutter must not retire the gesture before the finger returns.
        expect(release).not.toHaveBeenCalled();
        await act(async () => grip().props.onResponderMove(dragAt(175, 25)));
        expect(drawnMarker()).not.toBeNull();
        await act(async () => grip().props.onResponderTerminate());
      } else {
        await act(async () => grip().props.onResponderRelease(pointer(x, y)));
      }
      expect(release).toHaveBeenCalledTimes(1);
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual(
        initialOrder,
      );
      expect(save).not.toHaveBeenCalled();
      expect(observedEdgeCalls).toEqual(allow ? [13] : []);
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
