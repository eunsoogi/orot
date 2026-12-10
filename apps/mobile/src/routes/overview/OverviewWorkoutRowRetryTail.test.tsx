import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { readIsolatedOverview } from '../../storage/secureDatabase';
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

const rowRetry = 'overview-metric-workoutHeartRate-retry';
const busyText = '운동 심박수 기록을 불러오지 못했어요.';
const refusedText = '운동 기록에 접근할 수 없어요.';
jest
  .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
  .mockImplementation(() => undefined);
const chart = {
  selection: ['heartRate'] as const,
  chart: { metrics: {}, quantityTruncated: false },
};
const tick = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 50));
  });
const skeleton = () =>
  screen.queryByTestId('overview-widget-skeleton-workoutHeartRate', {
    includeHiddenElements: true,
  });

// The producer publishes the ordinary chart ready first; the workout read
// follows it. The row re-read must last until that workout result arrives.
test.each([
  ['value', '120'],
  ['busy', busyText],
  ['permanent', refusedText],
] as const)(
  'a row re-read keeps reading through the workout tail -> %s',
  async (outcome, shown) => {
    const lane = await setup();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const ordinary = jest.mocked(readIsolatedOverview).mockClear();
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({ ...chart, selection: [...chart.selection] });
      return 'published';
    });
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
      ...resultFor(q),
      status: 'unavailable',
      reason: 'busy',
    }));
    const view = await render(
      <ConversationOverviewVisibility.Provider value={true}>
        <OverviewMetrics />
      </ConversationOverviewVisibility.Provider>,
    );
    try {
      await screen.findByTestId(rowRetry);
      let entered!: () => void;
      let release!: () => void;
      const enteredTail = new Promise<void>(resolve => (entered = resolve));
      const held = new Promise<void>(resolve => (release = resolve));
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => {
        entered();
        await held;
        if (outcome === 'value') return resultFor(q);
        return {
          ...resultFor(q),
          status: 'unavailable',
          ...(outcome === 'busy' ? { reason: 'busy' } : {}),
        };
      });
      await fireEvent.press(screen.getByTestId(rowRetry));
      await act(async () => {
        await enteredTail;
      });
      await tick();
      // The chart is ready and the workout read is held: still reading.
      const reads = lane.queryWorkoutPeriodHeartRate.mock.calls.length;
      expect(ordinary).toHaveBeenCalledTimes(2);
      expect(reads).toBe(2);
      expect(skeleton()).not.toBeNull();
      expect(screen.queryByTestId(rowRetry)).toBeNull();
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
      await act(async () => release());
      await tick();
      expect(skeleton()).toBeNull();
      expect(screen.getByText(new RegExp(shown))).toBeOnTheScreen();
      expect(screen.queryAllByTestId(rowRetry)).toHaveLength(
        outcome === 'busy' ? 1 : 0,
      );
      // No second read started behind the held one.
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(reads);
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = previous;
      lane.close();
    }
  },
);
