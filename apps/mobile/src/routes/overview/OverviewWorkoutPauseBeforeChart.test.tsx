import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/observableFocus';
import '../../../test-support/mocks/overviewDatabase';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  notifyOverviewHeartRateImportCommitted,
  notifyWorkoutImportCommitted,
} from '../../healthkit/workoutImportEvents';
import { t } from '../../i18n';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { notifyOverviewWidgetSelectionChanged } from './overviewWidgetSelectionEvents';
import {
  bindFixturePhase,
  captureOverviewAppState,
  comparisonMetric,
} from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

/** Mount with every ordinary chart held, so the workout row always paints first. */
async function mountWithHeldChart(options: { holdWorkout?: boolean } = {}) {
  const lane = await setup();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const charts: (() => void)[] = [];
  jest
    .mocked(readIsolatedOverview)
    .mockReset()
    .mockImplementation(async (_now, signal, publish) => {
      await new Promise<void>(resolve => charts.push(resolve));
      if (signal?.aborted) return 'discarded';
      publish({
        // One card has no drag wrapper, so the row would mount again (#4256).
        selection: ['heartRate', 'sleep'],
        chart: {
          metrics: { heartRate: comparisonMetric('heartRate', 74) },
          quantityTruncated: false,
        },
      });
      return 'published';
    });
  const native = options.holdWorkout ? lane.holdNativeQuery() : undefined;
  const notify = bindFixturePhase(lane.transition);
  const view = await render(<OverviewMetrics />);
  const enter = (phase: 'active' | 'inactive' | 'background') => {
    notify(phase);
    app.move(phase);
  };
  const move = (...phases: Parameters<typeof enter>[0][]) =>
    act(async () => phases.forEach(enter));
  return {
    lane,
    native,
    charts,
    enter,
    move,
    calls: () => lane.queryWorkoutPeriodHeartRate.mock.calls.length,
    answerNext(mean: number) {
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
        async request => ({ ...resultFor(request), mean }),
      );
    },
    async finishChart() {
      await act(async () => {
        for (const release of charts.splice(0)) release();
      });
      expect(await screen.findByText('74 BPM')).toBeVisible();
    },
    async close() {
      native?.release(true);
      for (const release of charts.splice(0)) release();
      await view.unmount();
      app.restore();
      AppState.currentState = previous;
      await lane.close();
    },
  };
}

test.each(['app switcher', 'background', 'lock'] as const)(
  'a return before the first chart reads only the chart again: %s',
  async pause => {
    const page = await mountWithHeldChart();
    try {
      const shown = await screen.findByText('120 BPM');
      expect(page.calls()).toBe(1);
      expect(screen.queryByText('74 BPM')).toBeNull();
      // A second read would be refused and would replace the shown value.
      page.lane.queryWorkoutPeriodHeartRate.mockRejectedValue(
        new Error('Synthetic native read failure.'),
      );
      for (let round = 1; round <= 2; round++) {
        await page.move('inactive');
        if (pause !== 'app switcher') await page.move('background');
        if (pause === 'lock') await act(async () => page.lane.revoke());
        expect(screen.getByText('120 BPM')).toBe(shown);
        await page.move('active');
        if (pause === 'lock')
          await act(async () => page.lane.restoreProtection());
        await waitFor(() => expect(page.charts).toHaveLength(round + 1));
        expect(screen.getByText('120 BPM')).toBe(shown);
      }
      await page.finishChart();
      expect(screen.getByText('120 BPM')).toBe(shown);
      expect(page.calls()).toBe(1);
      // The finished chart and workout stay settled on a later return.
      await page.move('inactive', 'background', 'active');
      expect(page.charts).toHaveLength(0);
      expect(page.calls()).toBe(1);
    } finally {
      await page.close();
    }
  },
);

test.each([
  ['workout', 'before', notifyWorkoutImportCommitted],
  ['workout', 'during', notifyWorkoutImportCommitted],
  ['heart rate', 'during', notifyOverviewHeartRateImportCommitted],
] as const)(
  'a %s import %s the pause still reads the workout once more',
  async (_source, when, notifyImport) => {
    const page = await mountWithHeldChart();
    try {
      expect(await screen.findByText('120 BPM')).toBeVisible();
      page.answerNext(121);
      // The import read has not started yet when the pause follows at once.
      await act(async () => {
        if (when === 'before') notifyImport();
        page.enter('inactive');
        page.enter('background');
        if (when === 'during') notifyImport();
      });
      expect(screen.getByText('120 BPM')).toBeVisible();
      await page.move('active');
      expect(await screen.findByText('121 BPM')).toBeVisible();
      expect(page.calls()).toBe(2);
      // The value read after the import is now the one that is kept.
      await page.move('inactive', 'background', 'active');
      await page.finishChart();
      expect(screen.getByText('121 BPM')).toBeVisible();
      expect(page.calls()).toBe(2);
    } finally {
      await page.close();
    }
  },
);

test.each([
  'deleted data',
  'changed selection',
  'replaced database',
  'next day',
] as const)(
  'a changed source during the pause is not covered by the shown value: %s',
  async change => {
    const page = await mountWithHeldChart();
    const clock = jest.spyOn(Date, 'now');
    try {
      expect(await screen.findByText('120 BPM')).toBeVisible();
      page.answerNext(121);
      await page.move('inactive', 'background');
      if (change === 'replaced database') page.lane.replaceOwner();
      if (change === 'next day') {
        const tomorrow = Date.now() + 86_400_000;
        clock.mockReturnValue(tomorrow);
      }
      if (change === 'deleted data')
        await act(async () => notifyLocalDataCleared());
      if (change === 'changed selection')
        await act(async () => notifyOverviewWidgetSelectionChanged());
      await page.move('active');
      await waitFor(() => expect(screen.queryByText('120 BPM')).toBeNull());
      if (change === 'deleted data' || change === 'changed selection')
        expect(await screen.findByText('121 BPM')).toBeVisible();
    } finally {
      clock.mockRestore();
      await page.close();
    }
  },
);

test('a workout read that was interrupted or refused starts again on return', async () => {
  const page = await mountWithHeldChart({ holdWorkout: true });
  try {
    await act(() => page.native!.entered);
    page.lane.queryWorkoutPeriodHeartRate.mockRejectedValueOnce(
      new Error('Synthetic native read failure.'),
    );
    await page.move('inactive', 'background', 'active');
    expect(
      await screen.findByText(t('overview.workoutHeartUnavailable')),
    ).toBeVisible();
    expect(page.calls()).toBe(2);
    await page.move('inactive', 'background', 'active');
    expect(await screen.findByText('120 BPM')).toBeVisible();
    expect(page.calls()).toBe(3);
  } finally {
    await page.close();
  }
});
