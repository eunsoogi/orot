import './startupSavedReportAppMocks';
import { render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import App from '../App';
import { createAppointmentStore } from './appointmentStore';
import * as AppAi from '../src/routes/AppConversationScene';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { observeColdOverviewForTest } from '../src/appEntry/coldOverviewTrace';
import { installNativeModule } from './installNativeModule';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { readSelectedOverviewProjection } from '../src/routes/overview/selectedOverviewSnapshot';
import { useOverviewMetrics } from '../src/routes/overview/useOverviewMetrics';
import { installOverviewNativeSceneFixture } from '../src/routes/overview/testSupport/overviewNativeSceneFixture';
import {
  seedStartupSavedReport,
  type StartupSeedMode,
} from '../src/routes/overview/testSupport/startupSavedReportSeed';
import * as secure from '../src/storage/secureDatabase';
import {
  createTimelineLog,
  observeSavedReads,
  observeStartupScreens,
  wait,
  type SavedReadDelays,
} from './startupTimelineObservers';

const { env } = require('node:process') as {
  env: Record<string, string | undefined>;
};
const { writeFileSync } = require('node:fs') as {
  writeFileSync(path: string, content: string): void;
};

export type StartupTimelineScenario = SavedReadDelays & {
  /** Fixed synthetic name of the written timeline. */
  readonly name: string;
  readonly seed: StartupSeedMode;
  /** The selected model's live conversation is another one than the
   * conversation whose saved reports the startup read showed. */
  readonly liveModelId?: string;
  /** `kept` runs the startup record over a stand-in of its native part, and
   * `none` runs without it. Otherwise the marks go into the timeline. */
  readonly record?: 'kept' | 'none';
};

/** Host the configured App over a seeded synthetic archive and record the
 * startup order: saved reads, card commits, the splash and live re-reads. */
export async function recordStartupTimeline(scenario: StartupTimelineScenario) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const scene = installOverviewNativeSceneFixture();
  const controller = new AbortController();
  const seeded = await seedStartupSavedReport(scenario.seed, controller.signal);
  const { database } = seeded;
  const { events, log: write } = createTimelineLog(() => performance.now());
  const log = (event: string) => {
    write(event);
    // The splash is gone; a touch is answered when this thread is free again.
    if (event === 'splash hidden') setTimeout(() => write('thread free'), 0);
  };
  jest.mocked(secure.openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(secure.isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  jest.mocked(appearanceStore.load).mockImplementation(async configured => {
    configured?.(database as SqlDatabase);
    return { avatar: 'neutral', name: null };
  });
  await saveOverviewWidgetSelection(createRecordRepository(database), [
    'sleep',
    'steps',
    'possibilities',
    'health-summary',
  ]);
  const snapshot = await readSelectedOverviewProjection(database, new Date());
  jest.mocked(useOverviewMetrics).mockReturnValue({
    selection: snapshot.selection,
    ...(snapshot.widgets ? { widgets: snapshot.widgets } : {}),
    metrics: snapshot.chart.metrics,
    quantityTruncated: snapshot.chart.quantityTruncated,
    workoutRead: { status: 'reading' as const },
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  const receipts: string[] = [];
  const stopTrace = scenario.record
    ? installNativeModule('OrotProviderDiagnostics', {
        report: (_feature: string, _lane: string, receipt: string) =>
          receipts.push(receipt),
        // Without this method the app has no record to write to.
        ...(scenario.record === 'kept' && {
          awaitFirstDisplay: () => wait(),
        }),
      })
    : observeColdOverviewForTest(
        receipt => {
          if (receipt.lane === 'entry' || receipt.stage === 'admission')
            log(`trace ${receipt.lane} ${receipt.stage} ${receipt.outcome}`);
        },
        () => performance.now(),
      );
  const liveModel = scenario.liveModelId
    ? { providerId: 'sample', modelId: scenario.liveModelId }
    : seeded.model;
  // Wrap each real service object once so its identity stays stable.
  const wrapped = new WeakMap<object, object>();
  const once = <T extends object>(value: T, make: (value: T) => T): T => {
    if (!wrapped.has(value)) wrapped.set(value, make(value));
    return wrapped.get(value) as T;
  };
  const actualAi = AppAi.useAppAiServices;
  const spies = [
    jest.spyOn(AppAi, 'useAppAiServices').mockImplementation(dependencies =>
      once(actualAi(dependencies), own => ({
        ...own,
        services: once(own.services, services => ({
          ...services,
          // A verified empty day, read through the real At a Glance hook.
          dailyReport: services.dailyReport && {
            ...services.dailyReport,
            lookup: async () => {
              log('daily saved read started');
              await wait();
              log('daily saved read completed');
              return {
                status: 'missing' as const,
                presentationOwner: () => true,
              };
            },
          },
          conversationSessionOptions: () => ({
            ...seeded.sessionOptions(true),
            continuousSession: async (signal: AbortSignal) => {
              log('live conversation attach started');
              const lease = await seeded.storage.continuousSession(
                liveModel,
                'synthetic-live',
                new Date().toISOString(),
                signal,
              );
              log('live conversation attach completed');
              return { ...lease, model: liveModel };
            },
          }),
        })),
      })),
    ),
    ...observeStartupScreens(log),
    ...observeSavedReads(log, scenario),
  ];
  const appointments = createAppointmentStore([]);
  log('startup');
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
    />,
  );
  return {
    events,
    receipts,
    /** Wait until the Possibility card shows a settled live result. */
    async settle(timeout = 20_000) {
      await waitFor(
        () => {
          expect(screen.queryByTestId('startup-surface')).toBeNull();
          expect(
            events.some(({ event }) =>
              /^card possibility live (shown|empty|error) shown$/.test(event),
            ),
          ).toBe(true);
        },
        { timeout, interval: 50 },
      );
      await wait(300);
    },
    async finish() {
      await view.unmount();
      spies.forEach(spy => spy.mockRestore());
      stopTrace();
      controller.abort();
      seeded.close();
      scene.restore();
      AppState.currentState = phase;
      const directory = env.OROT_TEST_STARTUP_TIMELINE_DIRECTORY;
      if (directory && /^[a-z0-9-]+$/.test(scenario.name))
        writeFileSync(
          `${directory}/${scenario.name}.md`,
          `| ms | task | event |\n| --- | --- | --- |\n${events.map(e => `| ${e.at} | ${e.task} | ${e.event} |`).join('\n')}\n`,
        );
    },
  };
}
