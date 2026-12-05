import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  one,
  resultFor,
  setup,
} from './testSupport/overviewWorkoutCardHarness';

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
  'an outer writer keeps the workout, a deletion re-reads it, a lock is no gate [%s]',
  async scenario => {
    const lane = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const initialRefusal = scenario.startsWith('initial-refusal');
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    // Hold the first native workout read; no app protection proof exists to hold.
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => {
      enter();
      await held;
      return initialRefusal
        ? { ...resultFor(q), status: 'unavailable' }
        : resultFor(q);
    });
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
      if (scenario === 'deleted') {
        // Product deletions commit and then announce the removed source.
        await lane.repository.delete('health_observation', lane.first.id);
        await act(async () =>
          notifyLocalSourceDeleted('healthkit', new Set([lane.first.id])),
        );
      }
      await act(async () => {
        if (scenario.includes('denied')) lane.revoke();
        release();
      });
      if (scenario === 'writer') {
        // An unrelated writer neither retires nor re-reads the workout.
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      } else if (scenario === 'deleted') {
        // The announced deletion re-reads without the removed workout.
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        const ids = (call?: [{ workouts: readonly { id: string }[] }]) =>
          call?.[0].workouts.map(workout => workout.id);
        const [first, second] = lane.queryWorkoutPeriodHeartRate.mock.calls;
        expect(ids(first)).toContain(one.toLowerCase());
        expect(ids(second)).not.toContain(one.toLowerCase());
        expect(await screen.findByText('120 BPM')).toBeVisible();
      } else if (scenario === 'protection-denied') {
        // A lock notification during the read is no display gate.
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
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
      release();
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
