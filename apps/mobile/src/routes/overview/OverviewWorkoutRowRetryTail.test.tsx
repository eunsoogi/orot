import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/overviewDatabase';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { t } from '../../i18n';
import { notifyOverviewHeartRateImportCommitted } from '../../healthkit/workoutImportEvents';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { createMetric } from './testSupport/overviewMetricLayoutFixtures';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

const retry = 'overview-metric-load-retry';
const retiredRowAction = 'overview-metric-workoutHeartRate-retry';
const busyText = t('overview.metricPartialError');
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
test.each([
  ['value', '120 BPM'],
  ['busy', refusedText],
  ['permanent', refusedText],
] as const)(
  'the section retry reads only the failed workout lane -> %s',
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
      await screen.findByTestId(retry);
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
      await fireEvent.press(screen.getByTestId(retry));
      await act(async () => {
        await enteredTail;
      });
      await tick();
      const reads = lane.queryWorkoutPeriodHeartRate.mock.calls.length;
      expect(screen.queryByTestId(retry)).toBeNull();
      expect(ordinary).toHaveBeenCalledTimes(1);
      expect(reads).toBe(2);
      expect(skeleton()).not.toBeNull();
      expect(screen.queryByTestId(retiredRowAction)).toBeNull();
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
      await act(async () => release());
      await waitFor(() => {
        const row = screen.getByTestId('overview-workout-heart-rate-result');
        expect(row).toHaveTextContent(shown);
        expect(skeleton()).toBeNull();
      });
      expect(screen.queryAllByTestId(retry)).toHaveLength(0);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(reads);
    } finally {
      await view.unmount();
      app.restore();
      AppState.currentState = previous;
      lane.close();
    }
  },
);
test('an unproved full-read failure withdraws the workout row and retries from the section', async () => {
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
    await screen.findByTestId(retry);
    expect(screen.getByRole('alert')).toHaveTextContent(busyText);
    ordinary.mockRejectedValueOnce(
      new Error('Ordinary read failed before publication'),
    );
    await act(async () => notifyOverviewHeartRateImportCommitted());
    await screen.findByTestId('overview-metric-load-error');
    expect(screen.getByRole('alert')).toHaveTextContent(
      t('overview.metricError'),
    );
    expect(screen.queryByText(t('overview.metricStale'))).toBeNull();
    expect(screen.queryByTestId(retiredRowAction)).toBeNull();
    expect(screen.getByTestId('overview-metric-load-retry')).toBeEnabled();
    expect(ordinary).toHaveBeenCalledTimes(2);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    const recovery = lane.holdNativeQuery();
    try {
      await fireEvent.press(screen.getByTestId('overview-metric-load-retry'));
      await act(async () => recovery.entered);
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
      expect(screen.queryByTestId(retiredRowAction)).toBeNull();
    } finally {
      await act(async () => recovery.release(true));
    }
    await waitFor(() =>
      expect(screen.getByText(/120\s*BPM/)).toBeOnTheScreen(),
    );
    expect(screen.queryByTestId(retiredRowAction)).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(ordinary).toHaveBeenCalledTimes(3);
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    app.restore();
    AppState.currentState = previous;
    lane.close();
  }
});
test.each([
  'same owner',
  'retired',
  'protection denied',
  'protection stalled',
] as const)(
  'the section retry after the workout deadline protects the %s scope',
  async mode => {
    const lane = await setup();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    jest.useFakeTimers();
    let current = true;
    const proof = Object.assign(async () => current, {
      ownerCurrent: () => current,
    });
    const ordinary = jest.mocked(readIsolatedOverview).mockClear();
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish(
        {
          ...chart,
          selection: [...chart.selection],
          chart: {
            ...chart.chart,
            metrics: { heartRate: createMetric('heartRate') },
          },
        },
        proof,
      );
      return 'published';
    });
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => {
      await new Promise(resolve => setTimeout(resolve, 15_000));
      return { ...resultFor(q), status: 'unavailable', reason: 'timeout' };
    });
    const view = await render(
      <ConversationOverviewVisibility.Provider value={true}>
        <OverviewMetrics onEdit={jest.fn()} />
      </ConversationOverviewVisibility.Provider>,
    );
    try {
      await waitFor(() =>
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1),
      );
      await act(async () => jest.advanceTimersByTimeAsync(15_000));
      const action = await screen.findByTestId(retry);
      expect(
        screen.getByTestId('overview-fixture-ordinary-heart-value'),
      ).toBeVisible();
      expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled();
      if (mode === 'retired') {
        current = false;
        lane.replaceOwner();
      }
      const probe =
        mode.startsWith('protection') && lane.holdFirstProtectionProbe();
      await fireEvent.press(action);
      if (probe)
        await act(async () => {
          await probe.entered;
          if (mode === 'protection denied') probe.release(false);
          else await jest.advanceTimersByTimeAsync(15_000);
        });
      await waitFor(() => expect(screen.queryByTestId(retry)).toBeNull());
      if (probe) probe.release(false);
      if (mode === 'same owner') await screen.findByText(/120\s*BPM/u);
      else expect(screen.queryByText(/120\s*BPM/u)).toBeNull();
      expect(screen.queryByTestId(retiredRowAction)).toBeNull();
      expect(ordinary).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        mode === 'same owner' ? 2 : 1,
      );
    } finally {
      await view.unmount();
      jest.useRealTimers();
      app.restore();
      AppState.currentState = previous;
      lane.close();
    }
  },
);
