import { requestSharedBack } from '../test-support/requestSharedBack';
import '../test-support/startupSavedReportAppMocks';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { getGenericPassword } from 'react-native-keychain';
import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import App from '../App';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { createAppointmentStore } from '../test-support/appointmentStore';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import {
  apple,
  selectionStore,
} from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';
import { ensureHealthContextGeneration } from '../src/healthEvidence/healthContext/generation';
import { saveOverviewWidgetSelection } from '../src/routes/overview/metricSelection';
import { readSelectedOverviewProjection } from '../src/routes/overview/selectedOverviewSnapshot';
import { useOverviewMetrics } from '../src/routes/overview/useOverviewMetrics';
import { installOverviewNativeSceneFixture } from '../src/routes/overview/testSupport/overviewNativeSceneFixture';
import { installProtection } from '../src/routes/overview/testSupport/overviewPossibilityFixture';
import { guardedNativeDatabase } from '../src/storage/protectedReadEpoch';
import * as secure from '../src/storage/secureDatabase';
import {
  createTimelineLog,
  observeStartupScreens,
  type Card,
} from '../test-support/startupTimelineObservers';

jest.setTimeout(60_000);

/** The last committed state of a card, with the phase that rendered it. */
function last(events: readonly { event: string }[], card: Card) {
  const pattern = new RegExp(`^card ${card} (startup|live) (\\w+) shown$`);
  for (const { event } of [...events].reverse()) {
    const match = pattern.exec(event);
    if (match) return `${match[1]} ${match[2]}`;
  }
}

/** #3260: an account with no records, no model chosen yet, and so no
 * conversation and no saved-report lease. Health Pattern and Disease
 * Possibility hand over from the display-only startup preview to their live
 * cards: Health Pattern has no offered questions, and Possibility reports
 * the missing model with its recovery. Before the fix the
 * live cards never settled without a lease, so the preview (its loading copy
 * while its read ran, then its state, never an action) stayed for good.
 * The archive is a freshly migrated empty database; nothing is seeded.
 * `late`: the At a Glance selection is still loading when the ceiling lifts
 * the splash. (An attached conversation with no saved report is covered by
 * AppStartupSavedReportReveal.) */
test.each(['ready', 'late'] as const)(
  'empty migrated archive without a model (selection %s): both report widgets leave loading',
  async selection => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const scene = installOverviewNativeSceneFixture();
    installProtection(true);
    const connection = openSqliteTestDatabase(':memory:');
    // Stock op-sqlite serializes transactions per handle.
    let tail = Promise.resolve();
    const database = guardedNativeDatabase({
      ...connection.database,
      transaction(operation) {
        const result = tail.then(() =>
          connection.database.transaction(operation),
        );
        tail = result.then(
          () => {},
          () => {},
        );
        return result;
      },
    } as SqlDatabase);
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    jest.mocked(getGenericPassword).mockResolvedValue(false);
    jest
      .mocked(secure.openLocalAgentMemoryDatabase)
      .mockResolvedValue(database);
    jest
      .mocked(secure.isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === database);
    jest.mocked(appearanceStore.load).mockImplementation(async configured => {
      configured?.(database);
      return { avatar: 'neutral', name: null };
    });
    await saveOverviewWidgetSelection(createRecordRepository(database), [
      'sleep',
      'steps',
      'possibilities',
      'health-summary',
    ]);
    const snapshot = await readSelectedOverviewProjection(database, new Date());
    const ready = {
      selection: snapshot.selection,
      ...(snapshot.widgets ? { widgets: snapshot.widgets } : {}),
      metrics: snapshot.chart.metrics,
      quantityTruncated: snapshot.chart.quantityTruncated,
      workoutRead: { status: 'reading' as const },
      state: 'ready' as const,
      retry: jest.fn(),
      save: jest.fn(),
    };
    let selectionReady = selection === 'ready';
    jest
      .mocked(useOverviewMetrics)
      .mockImplementation(() =>
        selectionReady
          ? ready
          : { ...ready, widgets: undefined, metrics: {}, state: 'loading' },
      );
    const { events, log } = createTimelineLog(() => performance.now());
    const spies = observeStartupScreens(log);
    const appointments = createAppointmentStore([]);
    const app = () => (
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
        aiFeatureServiceDependencies={{
          selectedAi: {
            selectionStore: selectionStore(null),
            loadAppleOption: async () => apple,
          },
        }}
      />
    );
    const view = await render(app());
    try {
      await waitFor(
        () => expect(screen.queryByTestId('startup-surface')).toBeNull(),
        { timeout: startupSplashCeilingMs + 5_000, interval: 50 },
      );
      if (!selectionReady) {
        // The selection resolves only after the ceiling lifted the splash.
        selectionReady = true;
        await view.rerender(app());
      }
      await waitFor(
        () => {
          expect(last(events, 'summary')).toBe('live empty');
          expect(last(events, 'possibility')).toBe('live error');
        },
        { timeout: 10_000, interval: 50 },
      );
      // An unavailable read may change the dedicated status, never replace
      // the dashboard launcher with inline creation.
      const hidden = { includeHiddenElements: true };
      expect(
        screen.queryByTestId('overview-artifact-health-summary-create', hidden),
      ).toBeNull();
      expect(
        screen.queryByTestId('overview-create-possibility', hidden),
      ).toBeNull();
      await fireEvent.press(
        screen.getByTestId('overview-open-analysis-health-summary'),
      );
      // The old launcher slot now reaches the live Health Pattern screen.
      expect(screen.getByTestId('overview-health-pattern')).toBeVisible();
      expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
      expect(
        screen.queryByTestId('overview-artifact-health-summary-create', hidden),
      ).toBeNull();
      expect(screen.queryByTestId('overview-analysis-back')).toBeNull();
      await requestSharedBack();
      await fireEvent.press(
        screen.getByTestId('overview-open-analysis-possibilities'),
      );
      expect(screen.getByTestId('overview-create-possibility')).toBeVisible();
      expect(
        screen.getByTestId('overview-possibility-create-recover'),
      ).toBeVisible();
      expect(screen.queryByText('준비하는 중이에요.')).toBeNull();
      expect(
        screen.queryByText('저장한 질병 가능성 보고서를 확인하고 있어요.'),
      ).toBeNull();
      // Nothing was written for a conversation or report that does not exist.
      const { rows } = await connection.database.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='conversation_active_model'",
      );
      expect(rows).toHaveLength(0);
    } finally {
      await view.unmount();
      spies.forEach(spy => spy.mockRestore());
      scene.restore();
      connection.close();
      AppState.currentState = phase;
    }
  },
);
