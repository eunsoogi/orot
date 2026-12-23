import { OverviewMetricSelectionRoute } from './OverviewMetricSelectionRoute';
import { NavigationContext } from '@react-navigation/native';
import {
  choices,
  dragSurface,
  tile,
  grid,
  layout,
  pointer,
} from './testSupport/overviewWidgetGestureFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import { installOverviewWidgetViewport } from './testSupport/installOverviewWidgetViewport';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type RecordRepository } from '@orot/storage';
import { OverviewWidgetReorderHeader } from './OverviewWidgetReorderGrip';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';

import {
  ChartPressSample,
  expectContinuousLift,
} from './testSupport/overviewWidgetLiftAssertions';

let mockRecords: RecordRepository;
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => mockRecords,
  isCurrentLocalRecordRepository: (candidate: RecordRepository) =>
    candidate === mockRecords,
}));
test.each([320, 654])(
  'rendered drag, chart tap, interruption and durable order at width %s',
  width =>
    withReopenableDatabase(async db => {
      mockRecords = createRecordRepository(db.database);
      const viewport = installOverviewWidgetViewport(width);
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
                  <ChartPressSample choice={choice} onPress={tap} />
                </>
              )}
            />
          </NavigationContext.Provider>,
        );
        await layout(grid(), width, 360);
        for (const choice of choices) await layout(tile(choice), 320, 100);
        expect(
          choices.map(
            choice => screen.getByText(choice).props.accessibilityActions,
          ),
        ).toEqual([
          [{ name: 'increment' }],
          [{ name: 'increment' }, { name: 'decrement' }],
          [{ name: 'decrement' }],
        ]);
        expect(screen.queryAllByTestId(/^overview-widget-drag-/)).toHaveLength(
          0,
        );
        expect(
          screen.getAllByTestId(/^overview-widget-card-gesture-/),
        ).toHaveLength(3);
        await fireEvent.press(screen.getByTestId('chart-sleep'));
        expect(tap).toHaveBeenCalledTimes(1);
        await act(async () => {
          dragSurface().begin(pointer(160, 50));
        });
        expect(
          screen.getByTestId('overview-widget-insertion-slot'),
        ).toBeVisible();
        await expectContinuousLift(tap);
        await act(async () => {
          dragSurface().change(pointer(160, 60, 2));
        });
        expect(
          screen.queryByTestId('overview-widget-insertion-slot'),
        ).toBeNull();
        expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
          'sleep',
          'possibilities',
          'steps',
          'bodyMass',
        ]);
        await act(async () => {
          dragSurface().begin(pointer(160, 50));
        });
        await layout(
          screen.getByTestId('overview-metric-tile-steps'),
          320,
          112,
        );
        expect(
          screen.queryByTestId('overview-widget-insertion-slot'),
        ).toBeNull();
        await act(async () => dragSurface().end(pointer(160, 282)));
        expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
          'sleep',
          'possibilities',
          'steps',
          'bodyMass',
        ]);
        await layout(
          screen.getByTestId('overview-metric-tile-steps'),
          320,
          100,
        );
        await act(async () => dragSurface().begin(pointer(160, 50)));
        const initial = screen.getByTestId('overview-widget-insertion-slot')
          .props.accessibilityLabel;
        await act(async () => dragSurface().change(pointer(160, 60)));
        viewport.position.offset = width === 320 ? 225 : 115;
        await viewport.tick();
        expect(viewport.edge).toHaveBeenCalledWith(60, expect.any(Function));
        expect(
          screen.getByTestId('overview-widget-insertion-slot').props
            .accessibilityLabel,
        ).not.toBe(initial);
        viewport.position.height -= 20;
        await viewport.tick();
        expect(
          screen.queryByTestId('overview-widget-insertion-slot'),
        ).toBeNull();
        expect(viewport.frame).toBeUndefined();
        expect(viewport.release).toHaveBeenCalled();
        await act(async () => dragSurface().end(pointer(160, 60)));
        expect(await loadOverviewWidgetSelection(mockRecords)).toEqual([
          'sleep',
          'possibilities',
          'steps',
          'bodyMass',
        ]);
        viewport.position.height = 300;
        viewport.position.offset = 0;
        await act(async () => dragSurface().begin(pointer(160, 50)));
        const target = width === 320 ? pointer(160, 282) : pointer(160, 166);
        await act(async () => {
          dragSurface().change(target);
        });
        expect(
          screen.getByTestId('overview-widget-insertion-slot'),
        ).toBeVisible();
        await act(async () => {
          dragSurface().end(target);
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
        db.reopen();
        mockRecords = createRecordRepository(db.database);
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
        viewport.restore();
      }
    }),
);
