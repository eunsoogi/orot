import { screen, within } from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';

type Phase = 'active' | 'inactive' | 'background';

/** Feed the native adapter and the real RN AppState subscribers in the same transition. */
export function bindFixturePhase(transition: (phase: Phase) => void) {
  return (phase: Phase) => {
    AppState.currentState = phase;
    transition(phase);
    DeviceEventEmitter.emit('appStateDidChange', { app_state: phase });
  };
}

export const assertHeartPanel = () => {
  const panel = within(screen.getByTestId('overview-heart-panel'));
  for (const [metric, bpm] of [
    ['heartRate', '74 BPM'],
    ['restingHeartRate', '56 BPM'],
    ['walkingHeartRate', '86 BPM'],
  ] as const) {
    expect(
      within(panel.getByTestId('overview-metric-' + metric)).getByText(bpm),
    ).toBeVisible();
  }
  return screen.getByTestId('overview-workout-heart-rate-result');
};
