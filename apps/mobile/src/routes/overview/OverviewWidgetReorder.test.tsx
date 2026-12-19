import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import { act } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import * as measurement from './overviewWidgetGridMeasurement';
import {
  choices,
  grip,
  grid,
  layout,
  measureRenderedMarker,
  pointer,
} from './testSupport/overviewWidgetGestureFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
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
test.each([320, 654])(
  'rendered drag, chart tap, interruption and durable order at width %s',
  async width => {
    const db = await openMigratedMemoryDatabase();
    mockRecords = createRecordRepository(db.database);
    const dimensions = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width, height: 800, scale: 3, fontScale: 1 });
    const content = {} as NonNullable<
      ReturnType<
        NonNullable<
          ReturnType<typeof routeScroll.useNavigationRouteScrollPosition>
        >['readViewport']
      >
    >['content'];
    let viewportHeight = 300;
    let offset = 0;
    const measured = jest
      .spyOn(measurement, 'measureOverviewWidgetGrid')
      .mockImplementation((host, cb) => {
        if (!measureRenderedMarker(host, cb, 0, -offset))
          cb(0, 0, width, host === content ? 800 : 360, 0, -offset);
      });
    const edge = jest.fn();
    const release = jest.fn();
    const scroll = jest
      .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
      .mockReturnValue({
        readViewport: () => ({
          x: 0,
          y: 0,
          width,
          height: viewportHeight,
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
    const tick = async () => {
      await act(async () => frame?.(0));
    };
    try {
      await saveOverviewWidgetSelection(mockRecords, [
        'sleep',
        'possibilities',
        'steps',
        'bodyMass',
      ]);
      const tap = jest.fn();
      const view = await render(
        <NavigationContext.Provider
          value={
            { isFocused: () => true, addListener: () => () => {} } as never
          }
        >
          <OverviewMetricTiles
            choices={choices}
            renderTile={choice => (
              <>
                <OverviewWidgetReorderHeader>
                  <Text>{choice}</Text>
                </OverviewWidgetReorderHeader>
                <Pressable testID={`chart-${choice}`} onPress={tap}>
                  <Text>Plot</Text>
                </Pressable>
              </>
            )}
          />
        </NavigationContext.Provider>,
      );
      await layout(grid(), width, 360);
      for (const choice of choices)
        await layout(
          screen.getByTestId(`overview-metric-tile-${choice}`),
          320,
          100,
        );
      expect(
        choices.map(
          choice =>
            screen.getByTestId(`overview-widget-drag-${choice}`).props
              .accessibilityActions,
        ),
      ).toEqual([
        [{ name: 'increment' }],
        [{ name: 'increment' }, { name: 'decrement' }],
        [{ name: 'decrement' }],
      ]);
      await fireEvent.press(screen.getByTestId('chart-sleep'));
      expect(tap).toHaveBeenCalledTimes(1);
      await act(async () => {
        grip().props.onResponderGrant(pointer(160, 50));
      });
      expect(
        screen.getByTestId('overview-widget-insertion-slot'),
      ).toBeVisible();
      await act(async () => {
        grip().props.onResponderMove(pointer(160, 60, 2));
      });
      expect(screen.queryByTestId('overview-widget-insertion-slot')).toBeNull();
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
        'sleep',
        'possibilities',
        'steps',
        'bodyMass',
      ]);
      await act(async () => {
        grip().props.onResponderGrant(pointer(160, 50));
      });
      await layout(screen.getByTestId('overview-metric-tile-steps'), 320, 112);
      expect(screen.queryByTestId('overview-widget-insertion-slot')).toBeNull();
      await act(async () => grip().props.onResponderRelease(pointer(160, 282)));
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
        'sleep',
        'possibilities',
        'steps',
        'bodyMass',
      ]);
      await layout(screen.getByTestId('overview-metric-tile-steps'), 320, 100);
      await act(async () => grip().props.onResponderGrant(pointer(160, 50)));
      const initial = screen.getByTestId('overview-widget-insertion-slot').props
        .accessibilityLabel;
      await act(async () => grip().props.onResponderMove(pointer(160, 60)));
      offset = width === 320 ? 225 : 115;
      await tick();
      expect(edge).toHaveBeenCalledWith(60, expect.any(Function));
      expect(
        screen.getByTestId('overview-widget-insertion-slot').props
          .accessibilityLabel,
      ).not.toBe(initial);
      viewportHeight -= 20;
      await tick();
      expect(screen.queryByTestId('overview-widget-insertion-slot')).toBeNull();
      expect(frame).toBeUndefined();
      expect(release).toHaveBeenCalled();
      await act(async () => grip().props.onResponderRelease(pointer(160, 60)));
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
        'sleep',
        'possibilities',
        'steps',
        'bodyMass',
      ]);
      viewportHeight = 300;
      offset = 0;
      await act(async () => grip().props.onResponderGrant(pointer(160, 50)));
      const target = width === 320 ? pointer(160, 282) : pointer(160, 166);
      await act(async () => {
        grip().props.onResponderMove(target);
      });
      expect(
        screen.getByTestId('overview-widget-insertion-slot'),
      ).toBeVisible();
      await act(async () => {
        grip().props.onResponderRelease(target);
      });
      await waitFor(async () =>
        expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
          'steps',
          'possibilities',
          'bodyMass',
          'sleep',
        ]),
      );
      await view.unmount();
      const editor = await render(
        <NavigationContext.Provider
          value={
            { isFocused: () => true, addListener: () => () => {} } as never
          }
        >
          <OverviewMetricSelectionRoute
            actions={{ onBack: jest.fn() } as never}
          />
        </NavigationContext.Provider>,
      );
      await screen.findByTestId('overview-metric-choice-steps');
      expect(
        screen
          .getAllByTestId(/^overview-metric-choice-/)
          .slice(0, 3)
          .map(item => item.props.testID),
      ).toEqual([
        'overview-metric-choice-steps',
        'overview-metric-choice-bodyMass',
        'overview-metric-choice-sleep',
      ]);
      await editor.unmount();
    } finally {
      scroll.mockRestore();
      raf.mockRestore();
      cancelRaf.mockRestore();
      dimensions.mockRestore();
      measured.mockRestore();
      db.close();
    }
  },
);
