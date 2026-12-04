import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['active', 'lock'] as const)(
  'first workout read waits for a positive cold phase without blocking ordinary charts [%s]',
  async outcome => {
    const lane = await setup();
    const phase = AppState.currentState;
    const app = captureOverviewAppState();
    AppState.currentState = 'unknown';
    const bridge = conversationExecutionNative()!;
    // Production currentPhase is a current AppState getter, not a queued event payload.
    const probe = jest.fn(bridge.protectedDataAvailable);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...bridge,
      currentPhase: () => {
        const current = AppState.currentState;
        return current === 'active' ||
          current === 'background' ||
          current === 'inactive'
          ? current
          : 'unknown';
      },
      protectedDataAvailable: probe,
    });
    const ordinary = jest.mocked(readIsolatedOverview);
    ordinary.mockClear();
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({
        selection: ['heartRate'],
        chart: {
          metrics: {
            heartRate: {
              metric: 'heartRate',
              unit: 'count/min',
              timeZone: 'UTC',
              source: 'Synthetic',
              measuredAt: null,
              days: [],
              latest: { date: '2035-01-14', value: 74 },
              comparison: null,
            },
          },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
    const view = await render(<OverviewMetrics />);
    try {
      expect(await screen.findByText('74 BPM')).toBeVisible();
      // A queued native foreground notification is not itself current phase.
      await act(async () => lane.transition('active'));
      expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
      if (outcome === 'lock') {
        await act(async () => lane.revoke());
      }
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      if (outcome === 'active') {
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(screen.getByText('74 BPM')).toBeVisible();
        expect(ordinary).toHaveBeenCalledTimes(1);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      } else {
        expect(screen.getByText('74 BPM')).toBeVisible();
        expect(probe).not.toHaveBeenCalled();
        expect(lane.queryWorkoutPeriodHeartRate).not.toHaveBeenCalled();
      }
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = phase;
      lane.close();
    }
  },
);
