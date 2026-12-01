import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, ScrollView } from 'react-native';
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
    let interceptProof = initialRefusal;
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
          !interceptProof ||
          intercepted ||
          lane.queryWorkoutPeriodHeartRate.mock.calls.length <
            (initialRefusal ? 1 : 2) ||
          ++postNativeProofs !== 2
        )
          return bridge.protectedDataAvailable();
        intercepted = true;
        enter();
        return held;
      },
    });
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
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const view = await render(
      <NavigationRouteScrollView>
        <OverviewMetrics />
      </NavigationRouteScrollView>,
    );
    try {
      if (initialRefusal) {
        await entered;

        if (scenario !== 'initial-refusal-denied') {
          const writer = await lane.holdStartupWriter();
          await writer.release();
        }
        await act(async () => release(scenario === 'initial-refusal-writer'));
      }
      expect(
        await screen.findByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent('건강 기록을 불러오지 못했어요.');
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      const viewport = screen.getByTestId('navigation-route-scroll');
      await fireEvent.scroll(viewport, {
        nativeEvent: { contentOffset: { x: 0, y: 420 } },
      });
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      await fireEvent.scroll(viewport, {
        nativeEvent: { contentOffset: { x: 0, y: 0 } },
      });
      postNativeProofs = 0;
      interceptProof = !initialRefusal;
      await act(async () => {
        app.move('active');
        lane.transition('active');
      });
      if (initialRefusal) {
        if (scenario === 'initial-refusal-writer') {
          expect(await screen.findByText('120 BPM')).toBeVisible();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
          await waitFor(() =>
            expect(scrollTo).toHaveBeenCalledWith({
              x: 0,
              y: 420,
              animated: false,
            }),
          );
        } else {
          expect(screen.queryByText('120 BPM')).toBeNull();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
          expect(scrollTo).not.toHaveBeenCalled();
        }
        return;
      }
      await entered;

      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      if (scenario === 'writer') {
        const writer = await lane.holdStartupWriter();
        await writer.release();
      }
      if (scenario === 'deleted')
        await lane.repository.delete('health_observation', lane.first.id);
      await act(async () => release(scenario !== 'protection-denied'));
      if (scenario === 'writer') {
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(3);
        await waitFor(() =>
          expect(scrollTo).toHaveBeenCalledWith({
            x: 0,
            y: 420,
            animated: false,
          }),
        );
        expect(scrollTo).toHaveBeenCalledTimes(1);
      } else {
        expect(screen.queryByText('120 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      }
    } finally {
      release(false);
      scrollTo.mockRestore();
      await view.unmount();
      app.restore();
      AppState.currentState = phase;
      lane.close();
    }
  },
);
