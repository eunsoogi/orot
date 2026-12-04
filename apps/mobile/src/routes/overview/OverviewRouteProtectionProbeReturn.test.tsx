import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, ScrollView } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import OverviewRoute from '../OverviewRoute';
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
test.each(['app-first', 'native-first'] as const)(
  'keeps mounted cards and avoids data reads when the return protection probe is interrupted (%s)',
  async order => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const chartRead = jest.mocked(readIsolatedOverview);
    chartRead.mockClear();
    chartRead.mockImplementation(async (_when, _signal, publish) => {
      publish({
        selection: ['sleep', 'heartRate'],
        chart: {
          metrics: {
            heartRate: metric('heartRate', 74),
            sleep: metric('sleep', 410),
          },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const view = await render(
      <NavigationRouteScrollView>
        <OverviewRoute
          appointment={null}
          appointmentState="ready"
          onPrepareVisit={jest.fn()}
          onOpenSchedule={jest.fn()}
          onEditMetricSelection={jest.fn()}
        />
      </NavigationRouteScrollView>,
    );
    try {
      const workout = await screen.findByText('120 BPM');
      const heart = screen.getByText('74 BPM');
      const sleep = screen.getByTestId('overview-metric-sleep');
      const recent = screen.getByTestId('overview-recent-change-sleep');
      const reads = lane.statements.mock.calls.length;
      const protection = conversationExecutionNative()!;
      jest
        .spyOn(protection, 'protectedDataAvailable')
        .mockRejectedValueOnce(new Error('Synthetic bridge interruption'));

      const move = async (phase: 'inactive' | 'background' | 'active') => {
        if (order === 'app-first') {
          await act(async () => app.move(phase));
          await act(async () => lane.transition(phase));
        } else {
          await act(async () => lane.transition(phase));
          await act(async () => app.move(phase));
        }
        expect(screen.getByText('120 BPM')).toBe(workout);
        expect(screen.getByText('74 BPM')).toBe(heart);
        expect(screen.getByTestId('overview-metric-sleep')).toBe(sleep);
        expect(screen.getByTestId('overview-recent-change-sleep')).toBe(recent);
      };
      const scroll = screen.getByTestId('navigation-route-scroll');
      const scrollToOffset = (y: number) =>
        fireEvent.scroll(scroll, {
          nativeEvent: { contentOffset: { x: 0, y } },
        });
      await scrollToOffset(420);
      await move('inactive');
      await move('background');
      await move('active');
      expect(chartRead).toHaveBeenCalledTimes(1);
      expect(protection.protectedDataAvailable).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.statements.mock.calls.slice(reads)).toEqual([]);

      expect(scrollTo).not.toHaveBeenCalled();
      await fireEvent(scroll, 'scrollBeginDrag');
      await scrollToOffset(180);
      await move('inactive');
      await move('background');
      await move('active');
      await waitFor(() =>
        expect(scrollTo).toHaveBeenCalledWith({
          x: 0,
          y: 180,
          animated: false,
        }),
      );
      expect(chartRead).toHaveBeenCalledTimes(1);
      await act(async () => lane.revoke());
      expect(screen.queryByText('120 BPM')).toBeNull();
      expect(screen.queryByText('74 BPM')).toBeNull();
      expect(screen.queryByTestId('overview-recent-change-sleep')).toBeNull();
    } finally {
      scrollTo.mockRestore();
      await view.unmount();
      app.restore();
      AppState.currentState = originalPhase;
      await lane.close();
    }
  },
);
