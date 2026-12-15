import type { OverviewMetricProjection } from '../metricProjection';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { act, screen, waitFor, within } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeEventEmitter,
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

/** The workout row and the ordinary rows settle independently, and neither
 * waits for the other. Wait for all four before asserting the panel. */
export async function findSettledHeartPanel() {
  for (const bpm of ['120 BPM', '74 BPM', '56 BPM', '86 BPM'])
    await screen.findByText(bpm);
  return assertHeartPanel();
}

const ordinaryRead: { hold?: Promise<void> } = {};

/** Pass-through tab-read module whose ordinary projection a case can hold. */
export function holdableOverviewTabRead() {
  const actual = jest.requireActual<
    typeof import('../useOverviewPendingTabRead')
  >('../useOverviewPendingTabRead');
  return {
    ...actual,
    loadOverviewCompatibilityProjection: async (
      ...args: Parameters<typeof actual.loadOverviewCompatibilityProjection>
    ) => {
      if (ordinaryRead.hold) await ordinaryRead.hold;
      return actual.loadOverviewCompatibilityProjection(...args);
    },
  };
}

/** Hold the ordinary heart rows until the returned release runs. */
export function holdOrdinaryHeartRead() {
  let release!: () => void;
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  ordinaryRead.hold = hold;
  return () => {
    release();
    if (ordinaryRead.hold === hold) delete ordinaryRead.hold;
  };
}

/** The settled workout row paints while the held ordinary rows still load;
 * then release them. */
export async function paintWorkoutFirst(releaseOrdinary: () => void) {
  await screen.findByText('120 BPM');
  expect(screen.queryByText('74 BPM')).toBeNull();
  expect(
    screen.getByTestId('overview-widget-skeleton-heartRate', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  await act(async () => releaseOrdinary());
}

/** The tile's hidden decorative skeleton is shared by every row; the panel
 * names its loading once, after the shared loading delay. */
export async function expectUnifiedHeartLoading() {
  const panel = within(screen.getByTestId('overview-heart-panel'));
  await waitFor(() =>
    expect(
      panel.getAllByLabelText('저장된 건강 기록을 불러오는 중…'),
    ).toHaveLength(1),
  );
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
  // The RN preset already installs a Jest function. Restoring a spy on
  // that mock alone erases its subscription factory for the next test.
  const installed = AppState.addEventListener;
  const original = jest.isMockFunction(installed)
    ? installed.getMockImplementation()
    : undefined;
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
    restore() {
      spy.mockRestore();
      if (original && jest.isMockFunction(installed))
        installed.mockImplementation(original);
    },
  };
}

/** Deliver the same native protection event to every current owner, including
 * the cold-phase waiter. Each subscription must release exactly once. */
export function captureOverviewNativeExecution() {
  const restoreExecution = installNativeModule(
    'ConversationExecutionModule',
    {},
  );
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
      restoreExecution();
      expect(listeners.size).toBe(0);
    },
  };
}

export function comparisonMetric(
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
