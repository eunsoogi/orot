import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  createRecordRepository,
  type Appointment,
  type SqlDatabase,
} from '@orot/storage';
import App from '../App';
import { queuedTransactions } from './queuedTransactions';
import { createAppointmentStore } from './appointmentStore';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import {
  saveOverviewWidgetSelection,
  type OverviewWidgetChoice,
} from '../src/routes/overview/metricSelection';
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

/** Each saved chart read takes this long, so the splash has a known end. */
const chartMs = 400;
export const step = 20;

/** Cold-start the configured App over one archive on a fake clock. Import
 * `startupSavedReportAppMocks` before this module. */
export async function startupArchive({
  widgets = ['heartRate', 'steps', 'possibilities'],
  visits = [],
  prepare,
  chartsFail = false,
  now: seedClock,
}: {
  readonly widgets?: readonly OverviewWidgetChoice[];
  readonly visits?: Appointment[];
  /** Change the saved records before the first start. */
  readonly prepare?: (database: SqlDatabase) => Promise<void>;
  /** The saved charts cannot be read. */
  readonly chartsFail?: boolean;
  /** Pin workout seed timestamps to the test clock so UTC hour changes do not alter inclusion. */
  readonly now?: Date;
} = {}) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
  });
  const seeded = await seedStartupSavedReport(
    'no conversation',
    new AbortController().signal,
  );
  // overviewWorkoutCardHarness.setup() seeds workouts at Date.now() - 1h/-2h, which would
  // otherwise fall after startupMealClock() (16:00) between 18:00 and 23:59 local/UTC time.
  const clockSpy = seedClock
    ? jest.spyOn(Date, 'now').mockReturnValue(seedClock.getTime())
    : undefined;
  let lane: Awaited<ReturnType<typeof setup>>;
  try {
    lane = await setup({
      database: queuedTransactions(seeded.fixture.database),
      close: seeded.close,
    });
  } finally {
    clockSpy?.mockRestore();
  }
  const database = await secure.openLocalAgentMemoryDatabase();
  await saveOverviewWidgetSelection(createRecordRepository(database), widgets);
  await prepare?.(database);
  const read =
    (settleSteps = false) =>
    async (
      now: Date,
      signal: AbortSignal,
      publish: (value: SelectedOverviewSnapshot) => void,
    ) => {
      await new Promise(resolve => setTimeout(resolve, chartMs));
      if (chartsFail) throw new Error('Synthetic chart read');
      const value = await readStoredOverview(database, now, settleSteps);
      if (signal.aborted) return 'discarded' as const;
      publish(value);
      return 'published' as const;
    };
  // The mocked module itself, not the namespace copy of this import.
  Object.assign(require('../src/storage/secureDatabase'), {
    readIsolatedOverview: Object.assign(read(), {
      readInitial: read(true),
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
  const appointments = createAppointmentStore(visits);
  return {
    lane,
    /** Start the App and stop at the first frame without the splash. */
    async start(
      answerMs: number | undefined,
      mean = 120,
      /** What the system reports once the window is there. */
      shown?: () => Promise<void>,
    ) {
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
      await shown?.();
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
/** Everything drawn, in order, with text, style and labels, except one part. */
export function drawn(except?: string) {
  const draw = (node: Node | string): unknown => {
    if (Array.isArray(node)) return node.map(draw);
    if (node === null || typeof node === 'string') return node;
    const { testID } = node.props;
    if (except && testID === except) return testID;
    return [node.type, node.props, (node.children ?? []).map(draw)];
  };
  // Handlers are left out; they are not drawn. The navigator names each
  // mounted screen at random.
  return JSON.stringify(draw(screen.toJSON()), null, 1).replace(
    /"screenId": "[^"]+"/g,
    '"screenId"',
  );
}
