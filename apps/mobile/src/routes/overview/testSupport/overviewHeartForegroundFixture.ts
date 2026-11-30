import { screen, within } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';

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

/** The tile's hidden decorative skeleton and accessible loading copy are both shared. */
export function expectUnifiedHeartLoading() {
  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(
    panel.getAllByLabelText('저장된 건강 기록을 불러오는 중…'),
  ).toHaveLength(4);
  for (const metric of [
    'heartRate',
    'restingHeartRate',
    'walkingHeartRate',
    'workoutHeartRate',
  ])
    expect(
      panel.getByTestId(`overview-widget-skeleton-${metric}`, {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
}

/** RN's Jest AppState emitter is not a UIKit event. Drive the registered API separately. */
export function captureOverviewAppState() {
  const callbacks = new Set<(state: AppStateStatus) => void>();
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((event, callback) => {
      if (event === 'change') callbacks.add(callback);
      return {
        remove() {
          callbacks.delete(callback);
        },
      };
    });
  return {
    move(state: AppStateStatus) {
      AppState.currentState = state;
      for (const callback of callbacks) callback(state);
    },
    restore: () => spy.mockRestore(),
  };
}

/** Deliver the same native protection event to every current owner, including
 * the cold-phase waiter. Each subscription must release exactly once. */
export function captureOverviewNativeExecution() {
  const previous = NativeModules.ConversationExecutionModule;
  NativeModules.ConversationExecutionModule = {};
  const listeners = new Set<(event: object) => void>();
  const add = jest
    .spyOn(NativeEventEmitter.prototype, 'addListener')
    .mockImplementation((_name, listener) => {
      listeners.add(listener);
      return {
        remove() {
          expect(listeners.delete(listener)).toBe(true);
        },
      };
    });
  return {
    emit(event: object) {
      for (const listener of [...listeners]) listener(event);
    },
    restore() {
      add.mockRestore();
      NativeModules.ConversationExecutionModule = previous;
      expect(listeners.size).toBe(0);
    },
  };
}
