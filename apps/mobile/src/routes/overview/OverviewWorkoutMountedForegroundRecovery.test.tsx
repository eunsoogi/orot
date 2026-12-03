import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, ScrollView } from 'react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import OverviewRoute from '../OverviewRoute';
import type { OverviewMetricProjection } from './metricProjection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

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

test.each(['restore', 'new-drag', 'locked', 'terminal', 'busy'] as const)(
  'foreground respects settled content, its scroll witness, and source changes: %s',
  async outcome => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const isolated = jest.mocked(readIsolatedOverview);
    isolated.mockImplementation(async (_date, _signal, publish) => {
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
    lane.queryWorkoutPeriodHeartRate
      .mockImplementationOnce(async q => {
        if (outcome === 'busy')
          return { ...resultFor(q), status: 'unavailable', reason: 'busy' };
        return {
          ...resultFor(q),
          ...(outcome === 'terminal'
            ? { status: 'unavailable' as const }
            : { mean: 121 }),
        };
      })
      .mockImplementationOnce(async q => ({ ...resultFor(q), mean: 123 }));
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
    const move = (phase: 'active' | 'background' | 'inactive') =>
      act(async () => {
        app.move(phase);
        lane.transition(phase);
      });
    try {
      expect(
        await screen.findByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent(
        outcome === 'terminal' || outcome === 'busy'
          ? '건강 기록을 불러오지 못했어요.'
          : '121 BPM',
      );
      expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      expect(screen.getByText('74 BPM')).toBeVisible();
      if (outcome === 'busy') {
        await move('background');
        await move('active');
        expect(await screen.findByText('123 BPM')).toBeVisible();
        expect(screen.getByText('74 BPM')).toBeVisible();
        expect(isolated).toHaveBeenCalledTimes(1);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts);
        await move('background');
        await move('active');
        expect(screen.getByText('123 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
        return;
      }
      if (outcome === 'terminal') {
        await move('inactive');
        await move('active');
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        await move('background');
        await move('active');
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(isolated).toHaveBeenCalledTimes(1);
        expect(screen.getByText('74 BPM')).toBeVisible();
        expect(
          screen.getByTestId('overview-workout-heart-rate-result'),
        ).toHaveTextContent('건강 기록을 불러오지 못했어요.');
        await act(async () => {
          await lane.repository.delete('health_observation', lane.second.id);
          notifyLocalSourceDeleted('local', new Set([lane.second.id]));
        });
        expect(await screen.findByText('123 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(isolated).toHaveBeenCalledTimes(2);
        return;
      }
      const scroller = screen.getByTestId('navigation-route-scroll');
      await fireEvent.scroll(scroller, {
        nativeEvent: { contentOffset: { x: 0, y: 420 } },
      });
      const probe = lane.holdFirstProtectionProbe();
      await move('inactive');
      await fireEvent.scroll(scroller, {
        nativeEvent: { contentOffset: { x: 0, y: 0 } },
      });
      await move('background');
      await move('active');
      await waitFor(() => expect(probe.probes()).toBeGreaterThan(0));
      expect(scrollTo).not.toHaveBeenCalled();
      if (outcome === 'new-drag') await fireEvent(scroller, 'scrollBeginDrag');
      if (outcome === 'locked') {
        await act(async () => lane.revoke());
        await act(async () => probe.release(true));
        expect(screen.queryByText('121 BPM')).toBeNull();
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(scrollTo).not.toHaveBeenCalled();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        return;
      }
      await act(async () => probe.release(true));
      expect(await screen.findByText('121 BPM')).toBeVisible();
      expect(screen.getByText('74 BPM')).toBeVisible();
      expect(screen.getByTestId('overview-metric-sleep')).toBeVisible();
      expect(isolated).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      if (outcome === 'restore')
        await waitFor(() =>
          expect(scrollTo).toHaveBeenCalledWith({
            x: 0,
            y: 420,
            animated: false,
          }),
        );
      else {
        await act(
          async () =>
            new Promise<void>(resolve =>
              requestAnimationFrame(() => resolve()),
            ),
        );
        expect(scrollTo).not.toHaveBeenCalled();
      }
    } finally {
      scrollTo.mockRestore();
      await view.unmount();
      app.restore();
      AppState.currentState = originalPhase;
      lane.close();
    }
  },
);

test.each([false, true])(
  'reestablishes a visible workout after transient foreground loss (ordinary initially denied: %s)',
  async ordinaryFirstDenied => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const isolated = jest.mocked(readIsolatedOverview);
    isolated.mockReset();
    let chartReads = 0;
    isolated.mockImplementation(async (_date, _signal, publish) => {
      chartReads++;
      if (ordinaryFirstDenied && chartReads === 2) return 'discarded';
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
    lane.queryWorkoutPeriodHeartRate.mockImplementation(async q => ({
      ...resultFor(q),
      mean: 122,
    }));
    const view = await render(
      <OverviewRoute
        appointment={null}
        appointmentState="ready"
        onPrepareVisit={jest.fn()}
        onOpenSchedule={jest.fn()}
        onEditMetricSelection={jest.fn()}
      />,
    );
    const move = (phase: 'active' | 'background') =>
      act(async () => {
        app.move(phase);
        lane.transition(phase);
      });
    try {
      expect(await screen.findByText('122 BPM')).toBeVisible();
      expect(screen.getByText('74 BPM')).toBeVisible();
      const proof = lane.holdFirstProtectionProbe();
      await move('background');
      await move('active');
      await proof.entered;
      // A fresh positive native probe follows a transient negative on the
      // return; no protected-data-loss event or replacement is observed.
      await act(async () => proof.release(false));
      expect(await screen.findByText('122 BPM')).toBeVisible();
      expect(screen.getByText('74 BPM')).toBeVisible();
      expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = originalPhase;
      lane.close();
    }
  },
);
