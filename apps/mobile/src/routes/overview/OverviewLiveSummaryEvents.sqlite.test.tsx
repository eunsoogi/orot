import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import App from '../../../App';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { overviewAppHealthSummaryFixture } from './overviewHealthSummaryFixture';
import * as reportReader from './overviewHealthSummaryRead';
import { legacySummaryDependencies } from './testSupport/overviewHealthSummaryArchiveFixtures';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: require('../../aiFeatures/integration/featureServiceFixtures')
      .consent,
    disclosureSheet: null,
  }),
}));
jest.mock('../../storage/secureDatabase', () => ({
  ...jest.requireActual('../../storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
const summaryError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const detail = 'overview-artifact-health-summary';
function protection() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return (next: boolean) => {
    available = next;
    for (const watch of watchers)
      watch({ kind: 'protectedData', available: next });
  };
}
type SummaryFixture = Awaited<
  ReturnType<typeof overviewAppHealthSummaryFixture>
>;
function installDatabase(database: SummaryFixture['database']) {
  const owner = agentMemoryDatabaseFacade(database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === owner);
  return owner;
}
/** React Native's test stub must give each mount a removable subscription. */
function watchAppState(listeners = new Set<(state: AppStateStatus) => void>()) {
  return jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
}
function mountSummary(f: SummaryFixture) {
  const appointments = createAppointmentStore();
  return render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
      aiFeatureServiceDependencies={legacySummaryDependencies(f.dependencies)}
    />,
  );
}
const openSummary = async () =>
  fireEvent.press(
    await screen.findByTestId('overview-open-analysis-health-summary'),
  );
/** The whole App's live At a Glance Summary card after it displayed a
 * generated Summary. Ordinary use, including deleting a record its period
 * only counted, keeps it without a body read or the failure message. */
test.each([
  'unrelated HealthKit deletion',
  'app return with lock',
  'another conversation tool call',
  'in-period HealthKit deletion',
] as const)('live saved Summary card follows %s', async event => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const appListeners = new Set<(state: AppStateStatus) => void>();
  const appEvents = watchAppState(appListeners);
  const protect = protection();
  const f = await overviewAppHealthSummaryFixture();
  const owner = installDatabase(f.database);
  const reads = jest.spyOn(reportReader, 'readOverviewHealthSummary');
  const healthKitDelete = (id: string) =>
    act(async () => {
      await commitHealthKitChanges(f.repository, async writer =>
        Number(await writer.delete('health_observation', id)),
      );
    });
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const tools = createConversationArtifactStorage(owner);
    await tools.createSession(
      syntheticTurn.sessionId,
      await tools.currentGeneration(),
    );
    view = await mountSummary(f);
    await openSummary();
    const create = await screen.findByTestId(`${detail}-create`);
    await waitFor(() => expect(create).toBeEnabled());
    await fireEvent.press(create);
    // The card's container remounts when its state changes; query it anew.
    const card = () => within(screen.getByTestId(detail));
    expect(await card().findByTestId('health-summary-card')).toBeVisible();
    const before = reads.mock.calls.length;
    if (event === 'in-period HealthKit deletion') {
      // The Summary was valid when it was saved; a deletion of a row its
      // period only counted keeps the saved run (#3142).
      await healthKitDelete(f.inside.id);
      const { rows } = await f.database.execute(
        'SELECT COUNT(*) AS n FROM symptom_summary_runs',
      );
      expect(Number(rows[0]?.n)).toBe(1);
    } else if (event === 'unrelated HealthKit deletion') {
      const record = {
        ...f.inside,
        id: 'synthetic-unrelated-2012',
        effectiveAt: '2012-01-01T00:00:00Z',
        recordedAt: '2012-01-01T00:00:00Z',
      };
      await act(async () => {
        await f.repository.put('health_observation', record);
      });
      await healthKitDelete(record.id);
      expect(
        await f.repository.get('health_observation', record.id),
      ).toBeNull();
    } else if (event === 'app return with lock') {
      const move = (next: AppStateStatus) =>
        act(async () => {
          AppState.currentState = next;
          appListeners.forEach(listener => listener(next));
        });
      await move('inactive');
      await move('background');
      await act(async () => protect(false));
      await act(async () => protect(true));
      await move('active');
    } else {
      await act(async () => {
        await tools.appendToolEvent({
          ...syntheticTurn,
          event: startedToolEvent,
        });
      });
    }
    expect(card().getByTestId('health-summary-card')).toBeVisible();
    expect(card().queryByText(summaryError)).toBeNull();
    expect(reads.mock.calls.length - before).toBe(0);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view?.unmount();
    reads.mockRestore();
    appEvents.mockRestore();
    AppState.currentState = phase;
    f.close();
  }
});
test.each([false, true])(
  'failed Summary generation preserves an honest archive result (%s)',
  async previous => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const appEvents = watchAppState();
    protection();
    const f = await overviewAppHealthSummaryFixture();
    installDatabase(f.database);
    const reads = jest.spyOn(reportReader, 'readOverviewHealthSummary');
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      view = await mountSummary(f);
      await openSummary();
      const create = () => screen.getByTestId(`${detail}-create`);
      await waitFor(() => expect(create()).toBeEnabled());
      if (previous) {
        await fireEvent.press(create());
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      }
      const before = reads.mock.calls.length;
      f.failNextProvider();
      await fireEvent.press(create());
      const notice = await screen.findByTestId(detail + '-notice');
      expect(notice).toHaveTextContent(/AI 서비스/);
      expect(reads.mock.calls.length).toBe(before);
      const result = await reads.mock.results.at(-1)!.value;
      expect(result && result.status).toBe(previous ? 'saved' : null);
      const card = within(screen.getByTestId(detail));
      expect(card.queryByText('아직 만든 분석이 없어요.')).toBeNull();
      const text = f.saved.analysis.hypotheses[0]!.summary;
      if (previous) expect(card.getByText(text)).toBeVisible();
      expect(screen.getByTestId('rag-conversation-error')).toBeVisible();
      expect(card.queryByText(summaryError)).toBeNull();
      expect(card.queryByTestId(`${detail}-retry`)).toBeNull();
      expect(f.synthesize).toHaveBeenCalledTimes(previous ? 2 : 1);
    } finally {
      await view?.unmount();
      reads.mockRestore();
      appEvents.mockRestore();
      AppState.currentState = phase;
      f.close();
    }
  },
);
