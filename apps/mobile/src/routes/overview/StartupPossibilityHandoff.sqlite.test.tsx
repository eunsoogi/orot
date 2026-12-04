import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createOverviewReportSceneReceipt } from '../../generatedReports/overviewReportSceneReceipt';
import * as ownedPossibility from '../../generatedReports/readLatestOwnedPossibility';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

function Preview({ differentSession = false }: { differentSession?: boolean }) {
  return (
    useStartupOverviewReportViews(
      differentSession ? { id: 'other', version: 0 } : undefined,
    ).possibility ?? null
  );
}

test.each([
  'same scene',
  'new scene epoch',
  'new protection generation',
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
        selected: new Set(['possibility']),
      });
      const stagedReads = reads.mock.calls.length;
      expect(stagedReads).toBe(1);
      expect(reports.possibility.status).toBe('ready');
      const handoff = reports.handoff!;
      const opening = createOverviewReportSceneReceipt(
        controller.signal,
        () => true,
      );
      expect(await opening.open()).toBe(true);
      const lease = store.savedReportLease(store.getSnapshot().activeId)!;
      await expect(
        handoff.admits(f.database, lease, opening, owner.isCurrent),
      ).resolves.toBe(false);
      await expect(
        handoff.admits(
          database,
          { ...lease, id: 'other' },
          opening,
          owner.isCurrent,
        ),
      ).resolves.toBe(false);
      await expect(
        handoff.admits(
          database,
          { ...lease, version: lease.version + 1 },
          opening,
          owner.isCurrent,
        ),
      ).resolves.toBe(false);
      const draw = (live: boolean, differentSession = false) => (
        <StartupOverviewReportInputs.Provider
          value={{
            state: 'checked',
            reports: differentSession
              ? { ...reports, handoff: undefined }
              : reports,
          }}
        >
          {live ? (
            <Screen store={store} send={send} ownership={owner} />
          ) : (
            <Preview differentSession={differentSession} />
          )}
        </StartupOverviewReportInputs.Provider>
      );
      const view = await render(draw(false));
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
        expect(screen.queryByTestId(citation)).toBeNull();
        await view.rerender(draw(false, true));
        expect(screen.queryByText(answer.observations)).toBeNull();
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
        await view.rerender(draw(true));
        const liveBody = await screen.findByText(answer.observations);
        expect(liveBody).toBeVisible();
        if (mode !== 'same scene') {
          expect(reads.mock.calls.length).toBeGreaterThan(stagedReads);
          return;
        }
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
        });
        expect(screen.queryByText(answer.observations)).toBeNull();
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
