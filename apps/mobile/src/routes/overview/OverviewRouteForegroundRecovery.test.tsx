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
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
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
test.each([
  'healthy',
  'inconclusive',
  'locked',
  'owner-replaced',
  'workout-denied',
  'chart-denied',
  'source-changed',
  'second-background',
] as const)(
  'protects the complete mounted Overview on an unchanged tab after ordinary background: %s',
  async outcome => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const confirm = jest.mocked(readIsolatedOverview);
    let finishLate: (() => void) | undefined;
    confirm.mockImplementation(async (_when, _signal, publish) => {
      const count = confirm.mock.calls.length;
      // Exercise the transient protected chart discard observed on native return.
      if (
        outcome === 'chart-denied'
          ? count > 1
          : outcome === 'inconclusive' && count === 2
      )
        return 'discarded';
      if (
        count === 2 &&
        ['owner-replaced', 'second-background', 'source-changed'].includes(
          outcome,
        )
      ) {
        await new Promise<void>(resolve => {
          finishLate = resolve;
        });
      }
      publish({
        selection: ['sleep', 'heartRate'],
        chart: {
          metrics: {
            heartRate: metric(
              'heartRate',
              count === 1
                ? 74
                : outcome === 'source-changed' && count === 3
                  ? 78
                  : 76,
            ),
            sleep: metric('sleep', count === 1 ? 410 : 430),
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
          onRetryAppointments={jest.fn()}
          onPrepareVisit={jest.fn()}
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
      const probe = lane.holdFirstProtectionProbe();
      if (outcome === 'workout-denied' || outcome === 'chart-denied') {
        const native = conversationExecutionNative()!;
        const original = native.protectedDataAvailable;
        jest
          .spyOn(native, 'protectedDataAvailable')
          .mockImplementationOnce(original)
          .mockResolvedValue(false);
      }
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      expect(screen.getByText('74 BPM')).toBeVisible();
      await fireEvent.scroll(scroll, {
        nativeEvent: { contentOffset: { x: 0, y: 30 } },
      });
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      await probe.entered;
      expect(scrollTo).not.toHaveBeenCalled();
      if (outcome === 'workout-denied')
        await fireEvent(scroll, 'scrollBeginDrag');
      expect(screen.getByText('74 BPM')).toBeVisible();
      if (outcome === 'locked') {
        await act(async () => lane.revoke());
        await act(async () => probe.release(false));
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(screen.queryByTestId('overview-recent-change-sleep')).toBeNull();
        expect(confirm).toHaveBeenCalledTimes(1);
        await act(async () => lane.restoreProtection());
      } else {
        await act(async () => probe.release(outcome === 'healthy'));
      }
      if (outcome === 'chart-denied') {
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(confirm).toHaveBeenCalledTimes(4);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('74 BPM')).toBeNull();
        return;
      }
      if (outcome === 'owner-replaced') {
        await waitFor(() => expect(finishLate).toBeDefined());
        lane.replaceOwner();
        await act(async () => finishLate?.());
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(screen.queryByTestId('overview-recent-change-sleep')).toBeNull();
        return;
      }
      if (outcome === 'second-background') {
        await waitFor(() => expect(finishLate).toBeDefined());
        await act(async () => {
          app.move('background');
          lane.transition('background');
          finishLate?.();
        });
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(screen.queryByText('76 BPM')).toBeNull();
        await act(async () => {
          app.move('active');
          lane.transition('active');
        });
      }
      if (outcome === 'source-changed') {
        await waitFor(() => expect(finishLate).toBeDefined());
        await act(async () => notifyLocalSourceDeleted());
        expect(await screen.findByText('78 BPM')).toBeVisible();
        await act(async () => finishLate?.());
        expect(screen.queryByText('76 BPM')).toBeNull();
        return;
      }
      if (outcome === 'healthy') {
        expect(screen.getByText('74 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledTimes(1);
      } else {
        await waitFor(
          () =>
            expect(confirm).toHaveBeenCalledTimes(
              ['inconclusive', 'second-background'].includes(outcome) ? 3 : 2,
            ),
          {
            timeout: 1800,
          },
        );
        expect(await screen.findByText('76 BPM')).toBeVisible();
        if (outcome !== 'locked') {
          if (outcome === 'second-background')
            expect(screen.queryByText('120 BPM')).toBeNull();
          expect(screen.queryByRole('alert')).toBeNull();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        }
      }
      expect(screen.getByTestId('overview-recent-change-sleep')).toBeVisible();
      expect(screen.getByTestId('overview-metric-sleep')).toBeVisible();
      expect(
        screen.queryByTestId('overview-recent-changes-skeleton', {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      if (['healthy', 'inconclusive', 'second-background'].includes(outcome))
        await waitFor(() =>
          expect(scrollTo).toHaveBeenCalledWith({
            x: 0,
            y: 420,
            animated: false,
          }),
        );
      else expect(scrollTo).not.toHaveBeenCalled();
      scrollTo.mockRestore();
      await view.unmount();
      app.restore();
      AppState.currentState = originalPhase;
      await lane.close();
    }
  },
);
