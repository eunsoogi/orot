import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import OverviewRoute from '../OverviewRoute';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import type { OverviewMetricProjection } from './metricProjection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { setup } from './testSupport/overviewWorkoutCardHarness';
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
function metric(
  name: 'heartRate' | 'sleep',
  latest: number,
): OverviewMetricProjection {
  return {
    metric: name,
    unit: name === 'sleep' ? 'min' : 'count/min',
    timeZone: 'UTC',
    source: 'Synthetic',
    measuredAt: null,
    days: [],
    latest: { date: '2035-01-14', value: latest },
    comparison: {
      previous: latest - 3,
      recent: latest,
      previousCoverage: 1,
      recentCoverage: 1,
      previousDates: ['2035-01-07'],
      recentDates: ['2035-01-14'],
    },
  };
}
test.each(['ordinary', 'locked', 'source-changed', 'owner-replaced'] as const)(
  'keeps the mounted Overview on return and processes real changes: %s',
  async outcome => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const confirm = jest.mocked(readIsolatedOverview);
    confirm.mockImplementation(async (_when, _signal, publish) => {
      const count = confirm.mock.calls.length;
      publish({
        selection: ['sleep', 'heartRate'],
        chart: {
          metrics: {
            heartRate: metric('heartRate', count === 1 ? 74 : 78),
            sleep: metric('sleep', count === 1 ? 410 : 430),
          },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
    const view = await render(
      <NavigationRouteScrollView>
        <OverviewRoute
          appointment={null}
          appointmentState="ready"
          onOpenSchedule={jest.fn()}
          onEditMetricSelection={jest.fn()}
        />
      </NavigationRouteScrollView>,
    );
    try {
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(await screen.findByText('74 BPM')).toBeVisible();
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(screen.getByTestId('overview-metric-sleep')).toBeVisible();
      const scroll = screen.getByTestId('navigation-route-scroll');
      await fireEvent.scroll(scroll, {
        nativeEvent: { contentOffset: { x: 0, y: 420 } },
      });
      const body = screen.getByText('74 BPM');
      const workout = screen.getByText('120 BPM');
      const native = conversationExecutionNative()!;
      const before = lane.statements.mock.calls.length;
      const availability = jest.spyOn(native, 'protectedDataAvailable');
      await act(async () => {
        app.move('inactive');
        lane.transition('inactive');
        app.move('background');
        lane.transition('background');
        if (outcome === 'locked') {
          lane.revoke();
          lane.restoreProtection();
        }
        app.move('active');
        lane.transition('active');
      });
      expect(screen.getByText('74 BPM')).toBe(body);
      expect(screen.getByText('120 BPM')).toBe(workout);
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(screen.getByTestId('overview-metric-sleep')).toBeVisible();
      expect(
        screen.queryByTestId('overview-recent-changes-skeleton'),
      ).toBeNull();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.statements.mock.calls.slice(before)).toEqual([]);
      expect(availability).not.toHaveBeenCalled();

      if (outcome === 'source-changed') {
        await act(() => notifyLocalSourceDeleted());
        expect(await screen.findByText('78 BPM')).toBeVisible();
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(confirm).toHaveBeenCalledTimes(2);
      } else if (outcome === 'owner-replaced') {
        await act(() => {
          lane.replaceOwner();
          notifyLocalDataCleared();
        });
        expect(screen.queryByText('120 BPM')).toBeNull();
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = originalPhase;
      await lane.close();
    }
  },
);
