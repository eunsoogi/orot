import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { t } from '../../i18n';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  heartRate,
  refusedText,
} from './testSupport/overviewHeartPanelRetryFixture';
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

const sectionRetry = 'overview-metric-load-retry';
const sectionError = 'overview-metric-load-error';
const partialErrorText = t('overview.metricPartialError');
const transientRowText = '—';

// A source deletion invalidates the displayed sample. Only a transient
// failure permits a section retry without another source change.
test.each(['busy', 'refused'] as const)(
  'recovers a settled workout after %s revalidation',
  async failure => {
    const busy = failure === 'busy';
    const rowMessage = busy ? transientRowText : refusedText;
    const lane = await setup();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const ordinary = jest.mocked(readIsolatedOverview).mockClear();
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({
        selection: ['heartRate'],
        chart: { metrics: { heartRate }, quantityTruncated: false },
      });
      return 'published';
    });

    lane.queryWorkoutPeriodHeartRate
      .mockImplementationOnce(async q => ({ ...resultFor(q), mean: 121 }))
      .mockImplementationOnce(async q => ({
        ...resultFor(q),
        status: 'unavailable',
        ...(busy ? { reason: 'busy' as const } : {}),
      }))
      .mockImplementationOnce(async q => ({ ...resultFor(q), mean: 123 }));

    const view = await render(<OverviewMetrics />);
    const result = () =>
      screen.getByTestId('overview-workout-heart-rate-result');
    const move = (phase: 'active' | 'background') =>
      act(async () => {
        app.move(phase);
        lane.transition(phase);
      });
    try {
      expect(await screen.findByText('121 BPM')).toBeVisible();
      await move('background');
      await move('active');
      expect(result()).toHaveTextContent('121 BPM');
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);

      await act(async () => {
        await lane.repository.delete('health_observation', lane.second.id);
        notifyLocalSourceDeleted('local', new Set([lane.second.id]));
      });
      if (busy) {
        expect(await screen.findByTestId(sectionRetry)).toBeVisible();
        expect(screen.getByTestId(sectionError)).toHaveTextContent(
          partialErrorText,
        );
        expect(result()).toHaveTextContent(transientRowText);
      } else {
        expect(await screen.findByText(refusedText)).toBeVisible();
        expect(screen.queryByTestId(sectionRetry)).toBeNull();
      }
      expect(screen.queryByText('121 BPM')).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      const ordinaryReadsBeforeRecovery = ordinary.mock.calls.length;

      await move('background');
      await move('active');
      expect(result()).toHaveTextContent(rowMessage);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);

      expect(screen.getByText('70 BPM')).toBeVisible();
      expect(screen.queryByText('121 BPM')).toBeNull();
      if (busy) {
        await fireEvent.press(screen.getByTestId(sectionRetry));
      } else {
        expect(screen.queryByTestId(sectionRetry)).toBeNull();
        await act(async () => {
          await lane.repository.put('health_observation', lane.second);
          notifyWorkoutImportCommitted();
        });
      }
      expect(await screen.findByText('123 BPM')).toBeVisible();
      expect(screen.queryByText('121 BPM')).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(3);
      if (busy)
        expect(ordinary).toHaveBeenCalledTimes(ordinaryReadsBeforeRecovery);
      expect(screen.getByText('70 BPM')).toBeVisible();
      expect(screen.queryByTestId(sectionError)).toBeNull();
      expect(screen.queryByTestId(sectionRetry)).toBeNull();
      expect(screen.queryByText(refusedText)).toBeNull();
      expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = previous;
      await lane.close();
    }
  },
);

test('offers scoped section retry when a resumed workout revalidation times out', async () => {
  const lane = await setup();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  jest.useFakeTimers();
  const proof = Object.assign(async () => true, { ownerCurrent: () => true });
  const ordinary = jest.mocked(readIsolatedOverview).mockClear();
  ordinary.mockImplementation(async (_date, _signal, publish) => {
    publish(
      {
        selection: ['heartRate'],
        chart: { metrics: { heartRate }, quantityTruncated: false },
      },
      proof,
    );
    return 'published';
  });

  lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
    ...resultFor(q),
    mean: 121,
  }));

  const view = await render(<OverviewMetrics />);
  const move = (phase: 'active' | 'background') =>
    act(async () => {
      app.move(phase);
      lane.transition(phase);
    });
  let interruptedRead: ReturnType<typeof lane.holdNativeQuery> | undefined;
  let timedOutResume: ReturnType<typeof lane.holdNativeQuery> | undefined;
  try {
    expect(await screen.findByText('121 BPM')).toBeVisible();
    interruptedRead = lane.holdNativeQuery();
    await act(async () => {
      await lane.repository.delete('health_observation', lane.second.id);
      notifyLocalSourceDeleted('local', new Set([lane.second.id]));
    });
    await act(async () => interruptedRead?.entered);

    // Backgrounding pauses the in-flight revalidation; returning starts a
    // resumed read that times out and must expose the scoped section retry.
    timedOutResume = lane.holdNativeQuery();
    await move('background');
    await move('active');
    await act(async () => timedOutResume?.entered);
    await act(() => jest.advanceTimersByTime(15_000));

    expect(await screen.findByTestId(sectionRetry)).toBeVisible();
    expect(screen.getByTestId(sectionError)).toHaveTextContent(
      partialErrorText,
    );
    expect(
      screen.getByTestId('overview-workout-heart-rate-result'),
    ).toHaveTextContent(transientRowText);
    expect(screen.queryByText('121 BPM')).toBeNull();
    expect(screen.getByText('70 BPM')).toBeVisible();

    const ordinaryReadsBeforeRetry = ordinary.mock.calls.length;
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
      ...resultFor(q),
      mean: 123,
    }));
    await fireEvent.press(screen.getByTestId(sectionRetry));

    expect(await screen.findByText('123 BPM')).toBeVisible();
    expect(screen.queryByTestId(sectionRetry)).toBeNull();
    expect(screen.queryByTestId(sectionError)).toBeNull();
    expect(ordinary).toHaveBeenCalledTimes(ordinaryReadsBeforeRetry);
    await waitFor(() =>
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(4),
    );
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
  } finally {
    interruptedRead?.release(false);
    timedOutResume?.release(false);
    await view.unmount();
    jest.useRealTimers();
    app.restore();
    AppState.currentState = previous;
    await lane.close();
  }
});
