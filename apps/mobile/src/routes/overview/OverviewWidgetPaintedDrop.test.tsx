import { NavigationContext } from '@react-navigation/native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { StyleSheet, Text } from 'react-native';
import { appRadii } from '../../layout/appRadii';
import * as routeScroll from '../../navigation/NavigationRouteScrollView';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';
import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import * as measurement from './overviewWidgetGridMeasurement';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import {
  choices,
  grid,
  dragSurface,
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

test.each([
  'matched marker',
  'failed write',
  'coalesced final release',
  'stale physical marker',
  'missing physical marker',
  'outside grid',
  'same slot',
  'fully clipped marker',
  'marker touching viewport',
  'partly visible marker',
  'system cancellation',
  'second finger',
] as const)('only the painted Overview drop persists: %s', async scenario => {
  const db = await openMigratedMemoryDatabase();
  mockRecords = createRecordRepository(db.database);
  const baseline = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;
  const origin = { x: 20, y: 70 };
  const width = 320;
  const content = {};
  // The first slot's page frame ends at 170. Keep touch-up at page 172:
  // it is inside even the clipped viewport, but it may not have a marker to drop into.
  const viewportTop =
    scenario === 'fully clipped marker'
      ? 171
      : scenario === 'marker touching viewport'
        ? 170
        : scenario === 'partly visible marker'
          ? 169
          : 0;
  let released = false;
  const markerId = 'overview-widget-insertion-slot';
  const scroll = jest
    .spyOn(routeScroll, 'useNavigationRouteScrollPosition')
    .mockReturnValue({
      readViewport: () => ({
        x: 0,
        y: viewportTop,
        width: 390,
        height: 550,
        offset: 0,
        content,
      }),
      beginDragScroll: () => undefined,
      suspendScroll: () => () => {},
    } as unknown as ReturnType<
      typeof routeScroll.useNavigationRouteScrollPosition
    >);
  const measured = jest
    .spyOn(measurement, 'measureOverviewWidgetGrid')
    .mockImplementation((host, measure) => {
      if (host === content) {
        measure(0, 0, 390, 800, 0, 0);
        return;
      }
      const y =
        released && scenario === 'stale physical marker'
          ? origin.y - 116
          : origin.y;
      if (
        measureRenderedMarker(
          host,
          released && scenario === 'missing physical marker'
            ? () => {}
            : measure,
          origin.x,
          y,
        )
      )
        return;
      measure(0, 0, width, 332, origin.x, origin.y);
    });
  const nav = { isFocused: () => true, addListener: () => () => {} } as never;
  try {
    await saveOverviewWidgetSelection(mockRecords, baseline);
    const transaction = mockRecords.transaction.bind(mockRecords);
    const write = jest.spyOn(mockRecords, 'transaction');
    if (scenario === 'failed write')
      write.mockImplementationOnce(operation =>
        transaction(async (writer, sql) => {
          await operation(writer, sql);
          throw Error('synthetic failure after staging both checkpoint writes');
        }),
      );
    const mounted = await render(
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
    await layout(grid(), width, 332);
    for (const choice of choices)
      await layout(
        screen.getByTestId(`overview-metric-tile-${choice}`),
        width,
        100,
      );
    const at = (y: number) => pointer(origin.x + 295, origin.y + y);
    const handle = () => (viewportTop ? dragSurface('steps') : dragSurface());
    await act(async () => handle().begin(at(viewportTop ? 140 : 24)));
    const marker = screen.getByTestId(markerId);
    if (scenario === 'matched marker') {
      const material = within(marker).getByTestId(
        'overview-widget-insertion-material',
      );
      const style = StyleSheet.flatten(marker.props.style);
      expect(marker.props.pointerEvents).toBe('none');
      expect(style).not.toHaveProperty('overflow');
      expect(style).not.toHaveProperty('borderRadius');
      expect(material.props.roundedBoxCornerRadius).toBe(appRadii.glass);
      expect(style).not.toHaveProperty('borderWidth');
      expect(style).not.toHaveProperty('borderStyle');
      expect(style).not.toHaveProperty('backgroundColor');
      expect(material.type).toBe('ComposerGlassView');
      expect(material.props.pointerEvents).toBe('none');
    }
    const original = marker.props.accessibilityLabel;
    if (scenario !== 'same slot') {
      await act(async () => handle().change(at(viewportTop ? 102 : 166)));
      expect(screen.getByTestId(markerId).props.accessibilityLabel).not.toBe(
        original,
      );
    }
    // Drain the start-time checkpoint read before testing this release.
    expect(await loadOverviewWidgetSelection(mockRecords)).toEqual(baseline);
    released = true;
    const last = viewportTop
      ? at(102)
      : scenario === 'coalesced final release'
        ? at(282)
        : scenario === 'outside grid'
          ? pointer(origin.x - 4, origin.y + 166)
          : at(scenario === 'same slot' ? 26 : 166);
    // An interrupted hold stays retired even when its touch-up still arrives.
    if (scenario === 'system cancellation')
      await act(async () => handle().cancel());
    if (scenario === 'second finger')
      await fireEvent(grid(), 'touchStart', pointer(0, 0, 2));
    await act(async () => {
      handle().end(last);
      handle().end(last);
      // Each touch-up books a frame; let both run before the environment closes.
      await new Promise(requestAnimationFrame);
    });
    const moves =
      scenario === 'matched marker' || scenario === 'partly visible marker';
    await waitFor(async () =>
      expect({
        order: await loadOverviewWidgetSelection(mockRecords),
        writes: write.mock.calls.length,
      }).toEqual({
        order: moves
          ? ['steps', 'possibilities', 'sleep', 'bodyMass']
          : baseline,
        writes: moves || scenario === 'failed write' ? 1 : 0,
      }),
    );
    expect(screen.queryByTestId(markerId)).toBeNull();
    if (scenario === 'failed write')
      expect(await screen.findByRole('alert')).toBeVisible();
    if (scenario === 'matched marker') {
      await mounted.unmount();
      mockRecords = createRecordRepository(db.database);
      const reopenedWrite = jest.spyOn(mockRecords, 'transaction');
      const onBack = jest.fn(async () => true);
      await render(
        <NavigationContext.Provider value={nav}>
          <OverviewMetricSelectionRoute
            actions={{
              route: {
                key: 'widget-editor',
                name: 'overview-metric-selection',
              },
              onBack,
              onHome: async () => false,
              push: () => null,
              replace: () => null,
              registerLeaveState: () => () => {},
            }}
          />
        </NavigationContext.Provider>,
      );
      const steps = await screen.findByTestId('overview-metric-reorder-steps');
      expect(steps.props.accessibilityValue.text).toBe('1 / 3');
      expect(
        screen.getByTestId('overview-metric-reorder-sleep').props
          .accessibilityValue.text,
      ).toBe('2 / 3');
      await fireEvent.press(
        screen.getByTestId('overview-metric-selection-save'),
      );
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(reopenedWrite).not.toHaveBeenCalled();
      expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
        'steps',
        'possibilities',
        'sleep',
        'bodyMass',
      ]);
    }
  } finally {
    measured.mockRestore();
    scroll.mockRestore();
    db.close();
  }
});
