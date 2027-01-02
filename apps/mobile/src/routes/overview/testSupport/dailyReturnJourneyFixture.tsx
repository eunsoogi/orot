import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { act, render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../../../../App';
import { createAppointmentStore } from '../../../../test-support/appointmentStore';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import {
  expectSharedBackEnabled,
  requestSharedBack,
} from '../../../../test-support/requestSharedBack';
import { deferred } from '../../../../test-support/deferred';
import * as today from '../../../aiFeatures/integration/dailyReportTodayIdentity';
import { readDailyOverviewEligibility } from '../../../aiFeatures/integration/dailyReportOverviewEligibility';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { activeSessionExecution } from '../../../ragConversation/testSupport/continuousSessionFixture';
import * as storeModule from '../../../ragConversation/conversationSessions';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';
import { installDailyHistorySource } from './overviewDailyHistoryJourney';
import { registerOverviewNativeSceneFixture } from './overviewNativeSceneFixture';

jest.mock('../../../storage/officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));

let protectedData = true;
let protectionGeneration = 1;
const scene = registerOverviewNativeSceneFixture({
  protectedDataAvailable: async () => protectedData,
});
export const readyDailyScene = async () => ({
  status: 'ready',
  window: '00000000-0000-4000-8000-000000000222',
  lock:
    '00000000-0000-4000-8000-' + String(protectionGeneration).padStart(12, '0'),
});
export const card = 'overview-artifact-daily-report';
export const back = async () => {
  await waitFor(() => expectSharedBackEnabled());
  await requestSharedBack();
};

export async function mounted(
  saved: boolean,
  remote: boolean,
  sharedRetention = false,
) {
  protectedData = true;
  protectionGeneration = 1;
  const app = captureDisplayTransitions();
  const date = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  scene().dailyReportProbe(readyDailyScene);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...activeSessionExecution(),
    currentPhase: () =>
      AppState.currentState === 'background' ? 'background' : 'active',
    protectedDataAvailable: async () => protectedData,
  });
  const f = await dailyArtifactFixture(':memory:', identity, remote);
  if (saved) {
    const run = f.services.dailyReport.start(identity, {
      kind: 'reuse_or_generate',
    });
    if (run.status !== 'started') throw new Error('seed refused');
    await run.result;
  }
  const database = guardedNativeDatabase(f.database);
  await initializeMemoryOnlyTempStore(database);
  // The actual native detail adoption reads a committed typed conversation
  // artifact from the same report database. The older dashboard diagnostic
  // intentionally keeps its original separate transcript fixture.
  let sequence = 0;
  const storage = createConversationArtifactStorage(f.database);
  const now = () => '2035-01-01T12:00:00.000Z';
  const sessionOptions = sharedRetention
    ? {
        continuousSession: async (signal: AbortSignal) => ({
          model: f.selection,
          ...(await storage.continuousSession(
            f.selection,
            'shared-session-' + ++sequence,
            now(),
            signal,
          )),
        }),
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => 'shared-extra-' + ++sequence,
          now,
        }),
        restoreSession: async () => [],
      }
    : f.retention.options;
  const recordGate = deferred<void>();
  const modelGate = deferred<void>();
  let holdModel = false;
  let failModel = false;
  const lookup = jest.fn(async (signal: AbortSignal) => {
    if (holdModel) await modelGate.promise;
    if (failModel) throw new Error('synthetic selected model unavailable');
    return sessionOptions.continuousSession(signal);
  });
  const checks = (day: typeof identity, signal: AbortSignal) =>
    readDailyOverviewEligibility({
      identity: day,
      signal,
      now: '2035-01-01T12:00:00.000Z',
      timeZone: day.timeZone,
      openOwner: async () => ({ database, current: () => true }),
    });
  const read = jest.fn(async (day: typeof identity, signal: AbortSignal) => {
    await recordGate.promise;
    return checks(day, signal);
  });
  Object.assign(f.services, { overviewDailyEligibility: read });
  const restoreHistory = installDailyHistorySource({
    ...sessionOptions,
    continuousSession: lookup,
  });
  const create = storeModule.createConversationSessions;
  let store: ReturnType<typeof create> | undefined;
  const createSpy = jest
    .spyOn(storeModule, 'createConversationSessions')
    .mockImplementation(options => {
      const value = create(options);
      if (value.continuous) store = value;
      return value;
    });
  const sourceResolver = jest.spyOn(f.services, 'dailyReportSources');
  const appointments = createAppointmentStore();
  const view = await render(
    <App
      loadAppointments={async () => appointments.repository}
      loadRecordings={async () => []}
      loadHealthObservations={async () => []}
      aiFeatureServiceDependencies={f.appDependencies(true)}
    />,
  );
  const active = () => {
    const snapshot = store!.getSnapshot();
    return snapshot.sessions.find(item => item.id === snapshot.activeId)!;
  };
  return {
    f,
    sourceResolver,
    read,
    currentRecords: () => checks(identity, new AbortController().signal),
    lookup,
    active,
    setProbe: scene().dailyReportProbe,
    move: (phase: 'active' | 'background') => act(async () => app.move(phase)),
    protect: (available: boolean) =>
      act(async () => {
        protectedData = available;
        if (available) scene().unlock();
        else {
          protectionGeneration++;
          scene().lock();
        }
      }),
    owner: () => ({
      activeId: active().id,
      selectionEpoch: store!.selectionEpoch(active().id),
      modelRevision: active().modelSelectionAdmissionRevision,
    }),
    holdModel: () => {
      holdModel = true;
    },
    allowModel: () => {
      failModel = false;
    },
    releaseModel: (failed = false) =>
      act(async () => {
        holdModel = false;
        failModel = failed;
        modelGate.resolve();
      }),
    releaseRecords: () =>
      act(async () => {
        recordGate.resolve();
      }),
    async close() {
      recordGate.resolve();
      modelGate.resolve();
      await view.unmount();
      createSpy.mockRestore();
      restoreHistory.mockRestore();
      date.mockRestore();
      sourceResolver.mockRestore();
      f.close();
      app.restore();
    },
  };
}
