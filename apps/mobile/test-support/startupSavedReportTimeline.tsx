import './startupSavedReportAppMocks';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import App from '../App';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import * as AppAi from '../src/routes/AppConversationScene';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { observeColdOverviewForTest } from '../src/appEntry/coldOverviewTrace';
import { visitHealthFixture } from '../src/agent/visitQuestions/testing/healthContextFixture';
import { now as visitNow } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../src/aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../src/healthEvidence/localEvidenceRepository';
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
  calendarAccessWithdrawn,
  forgetCalendarAccessObservation,
  observeCalendarAccess,
} from '../src/storage/calendarAccessRecord';
import type { CalendarAccessState } from '../src/calendar/types';
import {
  createTimelineLog,
  syntheticCalendarBridge,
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
  /** Also show saved Visit Questions for an upcoming appointment. With
   * `calendarBuilt`, they rest on Calendar and show only with full access. */
  readonly visit?: { readonly startupMs?: number; calendarBuilt?: boolean };
  /** Calendar access the synthetic EventKit bridge reports. */
  readonly calendar?: CalendarAccessState;
};

/** Host the configured App over a seeded synthetic archive and record the
 * startup order: saved reads, card commits, the splash and live re-reads. */
export async function recordStartupTimeline(scenario: StartupTimelineScenario) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  // Only the calendar date is fixed (the synthetic appointment is upcoming);
  // timers and the elapsed-time clock stay real.
  if (scenario.visit)
    jest.useFakeTimers({
      now: new Date(visitNow),
      doNotFake: [
        'hrtime', 'nextTick', 'performance', 'queueMicrotask',
        'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
        'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval',
        'clearInterval', 'setTimeout', 'clearTimeout',
      ],
    });
  forgetCalendarAccessObservation();
  const scene = installOverviewNativeSceneFixture();
  const controller = new AbortController();
  const seeded = await seedStartupSavedReport(scenario.seed, controller.signal);
  const visit = scenario.visit ? await visitHealthFixture() : undefined;
  await visit?.save();
  const { database } = seeded;
  const { events, log } = createTimelineLog(() => performance.now());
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
    state: 'ready',
    retry: jest.fn(),
    save: jest.fn(),
  });
  const stopTrace = observeColdOverviewForTest(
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
  let visitReads = 0;
  const loadSavedVisitQuestions = async (appointmentId: string) => {
    log('visit saved read started');
    if (visitReads++ === 0) await wait(scenario.visit?.startupMs);
    try {
      // Calendar-built questions follow this launch's observed access, as
      // the saved generated-report references do.
      const hidden =
        scenario.visit?.calendarBuilt && (await calendarAccessWithdrawn());
      const saved = await loadSavedVisitQuestionState({
        appointmentId,
        records: visit!.records,
        sourceReader: createLocalHealthEvidenceRepository(visit!.database),
        readHealthContext: visit!.read,
        registry: new LocalEvidenceReferenceRegistry(),
      });
      return hidden && saved.status === 'ready'
        ? { ...saved, questions: [] }
        : saved;
    } finally {
      log('visit saved read completed');
    }
  };
  const actualAi = AppAi.useAppAiServices;
  const spies = [
    jest.spyOn(AppAi, 'useAppAiServices').mockImplementation(dependencies =>
      once(actualAi(dependencies), own => ({
        ...own,
        services: once(own.services, services => ({
          ...services,
          ...(visit ? { loadSavedVisitQuestions } : {}),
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
  const appointments = createAppointmentStore(
    visit ? [visit.prepared.appointment] : [],
  );
  log('startup');
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
      {...(scenario.calendar
        ? { calendarBridge: syntheticCalendarBridge(scenario.calendar, log) }
        : {})}
    />,
  );
  return {
    events,
    visitQuestion: visit?.question.questionText,
    /** Wait until both report cards show a settled live result. */
    async settle(timeout = 20_000) {
      await waitFor(
        () => {
          expect(screen.queryByTestId('startup-surface')).toBeNull();
          for (const card of ['summary', 'possibility'])
            expect(
              events.some(({ event }) =>
                new RegExp(`^card ${card} live (shown|empty|error) shown$`).test(
                  event,
                ),
              ),
            ).toBe(true);
        },
        { timeout, interval: 50 },
      );
      await wait(300);
    },
    /** A real invalidation after first display: access is withdrawn. */
    async withdrawCalendarAccess() {
      log('calendar access withdrawn');
      await act(async () => observeCalendarAccess('denied'));
      await wait(500);
    },
    async finish() {
      await view.unmount();
      spies.forEach(spy => spy.mockRestore());
      stopTrace();
      controller.abort();
      seeded.close();
      visit?.close();
      forgetCalendarAccessObservation();
      scene.restore();
      jest.useRealTimers();
      AppState.currentState = phase;
      const directory = env.OROT_TEST_STARTUP_TIMELINE_DIRECTORY;
      if (directory && /^[a-z0-9-]+$/.test(scenario.name))
        writeFileSync(
          `${directory}/${scenario.name}.md`,
          `| ms | event |\n| --- | --- |\n${events.map(e => `| ${e.at} | ${e.event} |`).join('\n')}\n`,
        );
    },
  };
}
