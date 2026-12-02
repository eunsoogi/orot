import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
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
test.each([
  'writer',
  'deleted',
  'protection-denied',
  'initial-refusal-writer',
  'initial-refusal-denied',
  'initial-refusal-writer-and-denied',
] as const)(
  'a late outer epoch change defers or re-proves only the same authorized cohort [%s]',
  async scenario => {
    const lane = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const bridge = conversationExecutionNative()!;
    const initialRefusal = scenario.startsWith('initial-refusal');
    let intercepted = false;
    let postNativeProofs = 0;
    let enter!: () => void;
    let release!: (allowed: boolean) => void;
    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });
    const held = new Promise<boolean>(resolve => {
      release = resolve;
    });
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...bridge,
      protectedDataAvailable: async () => {
        // After the native result, the first protection check is shared.
        // Hold the producer's subsequent check, before its final SQL proof.
        if (
          intercepted ||
          lane.queryWorkoutPeriodHeartRate.mock.calls.length < 1 ||
          ++postNativeProofs !== 2
        )
          return bridge.protectedDataAvailable();
        intercepted = true;
        enter();
        return held;
      },
    });
    if (initialRefusal)
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
        ...resultFor(q),
        status: 'unavailable',
      }));
    jest
      .mocked(readIsolatedOverview)
      .mockImplementation(async (_date, _signal, publish) => {
        publish({
          selection: ['heartRate'],
          chart: { metrics: {}, quantityTruncated: false },
        });
        return 'published';
      });
    const view = await render(
      <NavigationRouteScrollView>
        <OverviewMetrics />
      </NavigationRouteScrollView>,
    );
    let restoreFrame: number | undefined;
    let restoreCancelled = false;
    const requestFrame = jest.spyOn(globalThis, 'requestAnimationFrame');
    const cancelFrame = jest.spyOn(globalThis, 'cancelAnimationFrame');
    try {
      await entered;
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (scenario.includes('writer')) {
        const writer = await lane.holdStartupWriter();
        await writer.release();
      }
      if (scenario === 'deleted')
        await lane.repository.delete('health_observation', lane.first.id);
      await act(async () => release(!scenario.includes('denied')));
      if (scenario === 'writer') {
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        expect(
          lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
        ).toEqual(lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts);
      } else {
        expect(
          await screen.findByTestId('overview-workout-heart-rate-result'),
        ).toHaveTextContent('건강 기록을 불러오지 못했어요.');
        expect(screen.queryByText('120 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
      if (initialRefusal) {
        // A terminal refusal is not an unfinished read, even if its original
        // proof encountered a writer or protection denial.
        await act(async () => {
          app.move('background');
          lane.transition('background');
        });
        // Hold the foreground scroll restoration until after unmount. A real
        // animation frame may fire late enough to outlive the test environment.
        requestFrame.mockImplementationOnce(() => {
          restoreFrame = -1;
          return restoreFrame;
        });
        await act(async () => {
          app.move('active');
          lane.transition('active');
        });
        expect(restoreFrame).toBeDefined();
        expect(screen.queryByText('120 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        expect(readIsolatedOverview).toHaveBeenCalledTimes(1);
      }
    } finally {
      release(false);
      await view.unmount();
      restoreCancelled = cancelFrame.mock.calls.some(
        ([id]) => id === restoreFrame,
      );
      requestFrame.mockRestore();
      cancelFrame.mockRestore();
      app.restore();
      AppState.currentState = phase;
      await lane.close();
    }
    if (initialRefusal) expect(restoreCancelled).toBe(true);
  },
);
