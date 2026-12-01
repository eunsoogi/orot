import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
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

test.each([
  'fallback',
  'denied',
  'proof-current',
  'proof-mismatch',
  'protection-denied',
] as const)(
  'reestablishes a visible workout after transient foreground loss (%s)',
  async mode => {
    const lane = await setup();
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const isolated = jest.mocked(readIsolatedOverview);
    isolated.mockReset();
    let chartReads = 0;
    const continuity = jest.fn(
      async () => mode === 'proof-current' || mode === 'protection-denied',
    );
    isolated.mockImplementation(async (_date, _signal, publish) => {
      chartReads++;
      if (
        (mode === 'denied' && chartReads === 2) ||
        (mode === 'protection-denied' && chartReads > 1)
      )
        return 'discarded';
      publish(
        {
          selection: ['sleep', 'heartRate'],
          chart: {
            metrics: {
              heartRate: metric('heartRate', 74),
              sleep: metric('sleep', 410),
            },
            quantityTruncated: false,
          },
        },
        mode.startsWith('proof-') || mode === 'protection-denied'
          ? continuity
          : undefined,
      );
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
      if (mode === 'protection-denied') {
        const native = conversationExecutionNative()!;
        jest.spyOn(native, 'protectedDataAvailable').mockResolvedValue(false);
      }
      await act(async () => proof.release(false));
      if (mode === 'protection-denied') {
        expect(
          await screen.findByTestId('overview-metric-load-error'),
        ).toBeVisible();
        expect(screen.queryByText('74 BPM')).toBeNull();
        expect(screen.queryByText('122 BPM')).toBeNull();
        expect(continuity).not.toHaveBeenCalled();
        expect(chartReads).toBe(4);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        return;
      }
      expect(await screen.findByText('122 BPM')).toBeVisible();
      expect(screen.getByText('74 BPM')).toBeVisible();
      expect(chartReads).toBe(
        mode === 'proof-current' ? 1 : mode === 'denied' ? 3 : 2,
      );
      expect(continuity).toHaveBeenCalledTimes(
        mode.startsWith('proof-') ? 1 : 0,
      );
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
