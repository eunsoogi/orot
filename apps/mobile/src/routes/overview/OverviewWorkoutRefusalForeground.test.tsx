import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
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

test.each(['same', 'deleted', 'selection', 'lock', 'bridge-error'] as const)(
  'a dispatched refusal during an exact writer retirement only reproofs the same scope after background [%s]',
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
    const view = await render(<OverviewMetrics />);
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
      expect(
        await screen.findByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent('건강 기록을 불러오지 못했어요.');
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
      if (scenario === 'same') {
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(ordinary).toHaveBeenCalledTimes(1);
      } else {
        expect(screen.queryByText('120 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = initialPhase;
      lane.close();
    }
  },
);
