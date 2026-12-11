import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import * as ownedPossibility from '../../generatedReports/readLatestOwnedPossibility';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  checkPossibilityArchiveSetupFailure,
  OwnedPossibility,
} from './testSupport/overviewPossibilityArchiveSetupFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

function Preview(_: { differentSession?: boolean }) {
  return useStartupOverviewReportViews().possibility ?? null;
}

test.each([
  'same scene',
  'new scene epoch',
  'new protection generation',
  'archive setup failure with exact proof',
  'archive setup failure without proof',
  'archive setup failure with pending send model',
] as const)(
  'transfers the startup possibility only to the exact live owner: %s',
  async mode => {
    const originalPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const native = NativeModules.ConversationExecutionModule;
    NativeModules.ConversationExecutionModule = {
      protectedDataAvailable: async () => true,
    };
    const scene = installOverviewNativeSceneFixture();
    const protection = installProtection();
    const f = await healthContextFixture();
    const { database, storage, Screen, newStore, onOpenCitation } =
      await openFixture(f);
    const store = newStore();
    const controller = new AbortController();
    const { send } = stockSender(f);
    const model = { providerId: 'sample', modelId: 'sample' };
    const owner = { isCurrent: () => true, subscribe: () => () => {} };
    const isCurrentDatabase = (candidate: typeof database) =>
      candidate === database;
    const archiveSetupFailure = mode.startsWith('archive setup failure');
    const onOpenSource = jest.fn();
    const services = {
      sendRagMessage: send,
      resolveArchivedCitation: jest.fn(),
    };
    const citation = 'generated-report-source-citation-0';
    try {
      jest.mocked(getGenericPassword).mockResolvedValue({
        service: 'com.orot.mobile.provider-selection.v1',
        username: 'provider-selection',
        password: JSON.stringify(model),
        storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
      });
      await completeCanonicalLocalStorageSetup(
        database,
        createRecordRepository(database),
        () => true,
      );
      await store.attachExisting('selected', 0, now);
      const seed = await render(<Screen store={store} send={send} />);
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await seed.unmount();
      await storage.continuousSession(
        model,
        'startup',
        new Date(now).toISOString(),
        controller.signal,
      );

      const reads = jest
        .spyOn(ownedPossibility, 'readLatestOwnedPossibility')
        .mockClear();
      const reports = await readStartupOverviewReports({
        database,
        isCurrentDatabase,
        signal: controller.signal,
        selected: new Set(
          archiveSetupFailure ? ['summary', 'possibility'] : ['possibility'],
        ),
      });
      const stagedReads = reads.mock.calls.length;
      expect(stagedReads).toBe(1);
      expect(reports.possibility).toMatchObject({
        status: 'ready',
        result: {
          savedReportCreatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        },
      });
      const handoff = reports.handoff!;
      const lease = store.savedReportLease(store.getSnapshot().activeId)!;
      expect(handoff.matchesOwner(f.database, lease)).toBe(false);
      expect(handoff.matchesOwner(database, { ...lease, id: 'other' })).toBe(
        false,
      );
      expect(
        handoff.matchesOwner(database, {
          ...lease,
          version: lease.version + 1,
        }),
      ).toBe(false);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(isCurrentDatabase);
      // Hold only send-model UI state, without changing the real store's
      // persisted lease, admission revision, or exact saved report.
      const pendingModel =
        mode === 'archive setup failure with pending send model';
      const snapshot = store.getSnapshot();
      const pendingSnapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map(session =>
          session.id === snapshot.activeId
            ? { ...session, modelSelectionPending: true }
            : session,
        ),
      };
      const liveStore = pendingModel
        ? { ...store, getSnapshot: () => pendingSnapshot }
        : store;
      const draw = (live: boolean, differentSession = false) => (
        <StartupOverviewReportInputs.Provider
          value={{
            state: 'checked',
            reports: differentSession
              ? { ...reports, handoff: undefined }
              : reports,
          }}
        >
          {live && archiveSetupFailure ? (
            <OwnedPossibility
              active
              store={liveStore}
              services={services}
              isCurrent={owner.isCurrent}
              onOpenSource={onOpenSource}
            />
          ) : live ? (
            <Screen store={store} send={send} ownership={owner} />
          ) : (
            <Preview differentSession={differentSession} />
          )}
        </StartupOverviewReportInputs.Provider>
      );
      const view = await render(draw(false));
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
        // The preview shows the saved source label as an inert chip.
        expect(screen.getByTestId(citation)).toBeDisabled();
        // Without an exact live owner the result is not handed off, but the
        // first display stays until the live widget settles its own read.
        await view.rerender(draw(false, true));
        expect(screen.getByText(answer.observations)).toBeVisible();
        expect(screen.getByTestId(citation)).toBeDisabled();
        if (mode === 'new scene epoch') {
          scene.status('pending');
          scene.status('ready');
        } else if (mode === 'new protection generation') {
          const module = NativeModules.ConversationExecutionModule;
          const sample = module.overviewChartForegroundStamp;
          // A new actual stamp can reach a live reader before its lock event.
          module.overviewChartForegroundStamp = async () => ({
            ...(await sample()),
            lock: '00000000-0000-4000-8000-000000000999',
          });
        }
        // An unrelated commit (here a tool-call style row) between the
        // startup read and handoff is not a data change for this report.
        await database.execute('CREATE TABLE synthetic_unrelated (v INTEGER)');
        if (archiveSetupFailure) {
          await checkPossibilityArchiveSetupFailure({
            redraw: noProof => view.rerender(draw(true, noProof)),
            withProof: mode !== 'archive setup failure without proof',
            checkReused: () => expect(reads).toHaveBeenCalledTimes(stagedReads),
          });
          if (pendingModel) {
            expect(screen.getByTestId(citation)).toBeEnabled();
            expect(
              screen.getByTestId('overview-create-possibility'),
            ).toBeDisabled();
            expect(
              screen.getByTestId('possibility-live-settled'),
            ).toBeVisible();
          }
          return;
        }
        await view.rerender(draw(true));
        const liveBody = await screen.findByText(answer.observations);
        expect(liveBody).toBeVisible();
        expect(reads).toHaveBeenCalledTimes(stagedReads);
        await fireEvent.press(screen.getByTestId(citation));
        expect(onOpenCitation).toHaveBeenCalledTimes(1);

        for (const phase of ['inactive', 'background', 'active'] as const) {
          await act(async () => {
            app.move(phase);
            protection.phase();
          });
          expect(screen.getByText(answer.observations)).toBe(liveBody);
          expect(liveBody).toBeVisible();
        }
        expect(reads).toHaveBeenCalledTimes(stagedReads);

        await act(async () => {
          await database.execute(
            'DELETE FROM conversation_artifacts WHERE id = ?',
            [handoff.possibilityStamp!.artifactId],
          );
          // Product report deletion notifies after commit.
          notifyLocalSourceDeleted();
        });
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
        expect(reads.mock.calls.length).toBeGreaterThan(stagedReads);
        expect(screen.queryByTestId(citation)).toBeNull();
      } finally {
        await view.unmount();
        reads.mockRestore();
      }
    } finally {
      controller.abort();
      store.dispose();
      scene.restore();
      NativeModules.ConversationExecutionModule = native;
      app.restore();
      AppState.currentState = originalPhase;
      f.close();
    }
  },
);
