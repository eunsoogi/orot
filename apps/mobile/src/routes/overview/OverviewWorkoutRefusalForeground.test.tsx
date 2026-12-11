import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { saveOverviewMetricSelection } from './metricSelection';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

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

const refused = '운동 기록에 접근할 수 없어요.';
// A busy or failing bridge is temporary: a failed row with its re-read.
const transient = '운동 심박수 기록을 불러오지 못했어요.';
const retryButton = () =>
  screen.queryByTestId('overview-metric-workoutHeartRate-retry');

const panel = (active: boolean) => (
  <ConversationOverviewVisibility.Provider value={active}>
    <OverviewMetrics />
  </ConversationOverviewVisibility.Provider>
);

test.each(['same', 'deleted', 'selection', 'lock', 'bridge-error'] as const)(
  'keeps a terminal workout refusal across unchanged foreground return [%s]',
  async scenario => {
    const lane = await setup();
    const initialPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => {
      enter();
      await held;
      if (scenario === 'bridge-error')
        throw new Error('Synthetic bridge failure');
      return { ...resultFor(q), status: 'unavailable' };
    });
    const ordinary = jest.mocked(readIsolatedOverview);
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({
        selection: ['heartRate'],
        chart: { metrics: {}, quantityTruncated: false },
      });
      return 'published';
    });
    const view = await render(panel(true));
    try {
      await entered;
      if (scenario === 'deleted') {
        await lane.repository.delete('health_observation', lane.first.id);
      } else if (scenario === 'selection') {
        // Heart remains selected, but the saved selection receipt changes.
        await saveOverviewMetricSelection(lane.repository, [
          'sleep',
          'heartRate',
        ]);
      } else {
        const legitimateWriter = await lane.holdStartupWriter();
        await legitimateWriter.release();
      }
      await act(async () => release());
      const shown = scenario === 'bridge-error' ? transient : refused;
      expect(
        await screen.findByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent(shown);
      expect(retryButton() !== null).toBe(scenario === 'bridge-error');
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      if (scenario === 'lock') await act(async () => lane.revoke());
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      expect(screen.queryByText('120 BPM')).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      expect(ordinary).toHaveBeenCalledTimes(1);
      if (scenario === 'same') {
        await view.rerender(panel(false));
        await view.rerender(panel(true));
        expect(
          screen.getByTestId('overview-workout-heart-rate-result'),
        ).toHaveTextContent(refused);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(ordinary).toHaveBeenCalledTimes(1);
      }
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = initialPhase;
      lane.close();
    }
  },
);

test.each(['settled', 'busy'] as const)(
  'retains the ordinary chart and settles the current workout across returns [%s]',
  async initial => {
    const lane = await setup();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const ordinary = jest.mocked(readIsolatedOverview).mockClear();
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
              comparison: {
                previous: 71,
                recent: 74,
                previousCoverage: 1,
                recentCoverage: 1,
                previousDates: ['2035-01-07'],
                recentDates: ['2035-01-14'],
              },
            },
          },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
    if (initial === 'busy')
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
        ...resultFor(q),
        status: 'unavailable',
        reason: 'busy',
      }));
    const expectedReads = 1;
    const view = await render(panel(true));
    try {
      if (initial === 'busy') {
        expect(
          await screen.findByTestId('overview-workout-heart-rate-result'),
        ).toHaveTextContent(transient);
        expect(retryButton()).not.toBeNull();
      } else expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(screen.getByText('74 BPM')).toBeVisible();
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      const expectedWorkout = initial === 'busy' ? transient : '120 BPM';
      expect(
        screen.getByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent(expectedWorkout);
      expect(screen.getByText('74 BPM')).toBeVisible();
      expect(ordinary).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        expectedReads,
      );

      await view.rerender(panel(false));
      await view.rerender(panel(true));
      expect(
        screen.getByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent(expectedWorkout);
      expect(screen.getByText('74 BPM')).toBeVisible();
      expect(ordinary).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        expectedReads,
      );
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = previous;
      await lane.close();
    }
  },
);
