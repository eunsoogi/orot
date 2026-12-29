import '../test-support/startupSavedReportAppMocks';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import App from '../App';
import { queuedTransactions } from '../test-support/queuedTransactions';
import { createAppointmentStore } from '../test-support/appointmentStore';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { t } from '../src/i18n';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import {
  readStoredOverview,
  type SelectedOverviewSnapshot,
} from '../src/routes/overview/selectedOverviewSnapshot';
import { useOverviewMetrics } from '../src/routes/overview/useOverviewMetrics';
import { installOverviewNativeSceneFixture } from '../src/routes/overview/testSupport/overviewNativeSceneFixture';
import {
  resultFor,
  setup,
} from '../src/routes/overview/testSupport/overviewWorkoutCardHarness';
import { seedStartupSavedReport } from '../src/routes/overview/testSupport/startupSavedReportSeed';
import * as secure from '../src/storage/secureDatabase';

jest.setTimeout(60_000);
const row = 'overview-workout-heart-rate-result';
/** Each saved chart read takes this long, so the splash has a known end. */
const chartMs = 400;
const step = 20;

/** Cold-start the configured App twice over one archive on a fake clock. */
async function archive() {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const scene = installOverviewNativeSceneFixture();
  const seeded = await seedStartupSavedReport(
    'no conversation',
    new AbortController().signal,
  );
  const lane = await setup({
    database: queuedTransactions(seeded.fixture.database),
    close: seeded.close,
  });
  const database = await secure.openLocalAgentMemoryDatabase();
  await saveOverviewWidgetSelection(createRecordRepository(database), [
    'heartRate',
    'steps',
    'possibilities',
  ]);
  const read =
    () =>
    async (
      now: Date,
      signal: AbortSignal,
      publish: (value: SelectedOverviewSnapshot) => void,
    ) => {
      await new Promise(resolve => setTimeout(resolve, chartMs));
      const value = await readStoredOverview(database, now);
      if (signal.aborted) return 'discarded' as const;
      publish(value);
      return 'published' as const;
    };
  // The mocked module itself, not the namespace copy of this import.
  Object.assign(require('../src/storage/secureDatabase'), {
    readIsolatedOverview: Object.assign(read(), {
      readInitial: read(),
      readCommitted: read(),
    }),
  });
  jest
    .mocked(useOverviewMetrics)
    .mockImplementation(
      jest.requireActual('../src/routes/overview/useOverviewMetrics')
        .useOverviewMetrics,
    );
  jest.mocked(appearanceStore.load).mockImplementation(async configured => {
    configured?.(database);
    return { avatar: 'neutral', name: null };
  });
  const appointments = createAppointmentStore([]);
  return {
    lane,
    /** Start the App and stop at the first frame without the splash. */
    async start(answerMs: number | undefined, mean = 120) {
      lane.queryWorkoutPeriodHeartRate.mockImplementation(async period => {
        await new Promise<void>(resolve => {
          if (answerMs !== undefined) setTimeout(resolve, answerMs);
        });
        return { ...resultFor(period), mean };
      });
      const began = Date.now();
      const view = await render(
        <App
          loadAppointments={async () => appointments.repository}
          loadRecordings={async () => []}
        />,
      );
      const pass = (ms: number) =>
        act(async () => jest.advanceTimersByTimeAsync(ms));
      while (
        !screen.queryByTestId('overview-heart-panel') ||
        screen.queryByTestId('startup-surface')
      ) {
        if (Date.now() - began > 15_000) throw new Error('The splash stayed.');
        await pass(step);
      }
      return { view, pass, splashMs: Date.now() - began };
    },
    async finish() {
      jest.useRealTimers();
      await lane.close();
      scene.restore();
      AppState.currentState = phase;
    },
  };
}

type Node = ReturnType<typeof screen.toJSON>;
/** Everything drawn except the workout row: order, text, style and labels. */
function others() {
  const draw = (node: Node | string): unknown => {
    if (Array.isArray(node)) return node.map(draw);
    if (node === null || typeof node === 'string') return node;
    const { testID } = node.props;
    if (testID === 'overview-metric-workoutHeartRate') return testID;
    return [node.type, node.props, (node.children ?? []).map(draw)];
  };
  // Handlers are left out; they are not drawn. The navigator names each
  // mounted screen at random.
  return JSON.stringify(draw(screen.toJSON()), null, 1).replace(
    /"screenId": "[^"]+"/g,
    '"screenId"',
  );
}

test('only the workout row differs while its read is open and after its answer', async () => {
  const drawn: string[][] = [];
  for (const answerMs of [0, 2_000]) {
    const app = await archive();
    jest.useFakeTimers();
    try {
      const { view, pass } = await app.start(answerMs);
      const frames = [others()];
      for (const ms of [400, 2_500]) {
        await pass(ms);
        frames.push(others());
      }
      expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
      drawn.push(frames);
      await view.unmount();
    } finally {
      await app.finish();
    }
  }
  // At each moment the rest equals the start whose read answered at once.
  expect(drawn[1]).toEqual(drawn[0]);
  // The answer itself, between the last two moments, moved nothing either.
  expect(drawn[1]![2]).toBe(drawn[1]![1]);
});

test('the splash ends with the stored values, however late the workout read answers', async () => {
  const splash: number[] = [];
  for (const answerMs of [0, 2_000, undefined]) {
    const app = await archive();
    jest.useFakeTimers();
    try {
      const { view, pass, splashMs } = await app.start(answerMs);
      splash.push(splashMs);
      if (answerMs === 2_000) {
        // Nothing is stored yet: only this row names its loading, later.
        expect(screen.queryByText('120 BPM')).toBeNull();
        await pass(400);
        expect(
          screen.getAllByLabelText(t('healthRecords.loading')),
        ).toHaveLength(1);
        await pass(2_500);
      }
      if (answerMs !== undefined)
        expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
      await view.unmount();
    } finally {
      await app.finish();
    }
  }
  expect(splash).toEqual([splash[0], splash[0], splash[0]]);
  expect(splash[0]).toBeLessThan(2_000);
});

test('the next start shows the stored answer in its first frame and replaces it in one step', async () => {
  const app = await archive();
  jest.useFakeTimers();
  try {
    const first = await app.start(0);
    await first.pass(1_000);
    await first.view.unmount();
    const next = await app.start(2_000, 131);
    expect(screen.getByTestId(row)).toHaveTextContent('120 BPM');
    while (screen.queryByText('120 BPM')) {
      expect(screen.queryByLabelText(t('healthRecords.loading'))).toBeNull();
      await next.pass(step);
    }
    expect(screen.getByTestId(row)).toHaveTextContent('131 BPM');
    await next.view.unmount();
  } finally {
    await app.finish();
  }
});
