import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('owns saved Heart selection independently of projection across switcher and background', async () => {
  const lane = await setup();
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  const phase = (value: 'inactive' | 'background' | 'active') => {
    AppState.currentState = value;
    lane.transition(value);
  };
  try {
    const view = await render(<OverviewMetrics />);
    try {
      const result = () =>
        screen.getByTestId('overview-workout-heart-rate-result');
      const reads = lane.queryWorkoutPeriodHeartRate;
      await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      expect(reads).toHaveBeenCalledTimes(1);
      for (const state of ['inactive', 'background'] as const) {
        await act(() => phase(state));
        await view.rerender(<OverviewMetrics />);
        await act(() => phase('active'));
        await view.rerender(<OverviewMetrics />);
        expect(result()).toHaveTextContent('120 BPM');
        expect(reads).toHaveBeenCalledTimes(1);
      }
      await act(() => phase('background'));
      expect(result()).toHaveTextContent('120 BPM');
      await view.rerender(<OverviewMetrics />);
      await act(() => phase('active'));
      await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
      expect(reads).toHaveBeenCalledTimes(1);
      await view.rerender(<OverviewMetrics />);
      expect(reads).toHaveBeenCalledTimes(1);

      await act(async () => {
        phase('background');
        await saveOverviewMetricSelection(lane.repository, ['sleep', 'steps']);
        phase('active');
      });
      await waitFor(() =>
        expect(screen.queryByTestId('overview-heart-panel')).toBeNull(),
      );
      expect(reads).toHaveBeenCalledTimes(1);
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = oldPhase;
    lane.close();
  }
});
