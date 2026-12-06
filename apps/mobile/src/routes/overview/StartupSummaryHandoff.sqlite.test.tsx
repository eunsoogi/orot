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
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { createConversationProjectionReaders } from '../../storage/conversationHistoryPresentation';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';
import * as overviewSummary from './overviewHealthSummaryRead';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

function Preview(_: { differentSession?: boolean }) {
  return useStartupOverviewReportViews().summary ?? null;
}

test('startup Summary is read once and keeps its live source target through ordinary returns', async () => {
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const native = NativeModules.ConversationExecutionModule;
  NativeModules.ConversationExecutionModule = {
    protectedDataAvailable: async () => true,
  };
  const scene = installOverviewNativeSceneFixture();
  const protection = installProtection(true);
  const f = await overviewHealthSummaryFixture();
  const sql = jest.fn(f.database.execute.bind(f.database));
  const transactions = jest.fn(f.database.transaction.bind(f.database));
  const { database, storage } = await openFixture({
    ...f,
    database: {
      ...f.database,
      execute: sql,
      transaction: transactions as typeof f.database.transaction,
    },
  });
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const controller = new AbortController();
  const model = { providerId: apple.provider.id, modelId: apple.modelId };
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  const isCurrentDatabase = (candidate: typeof database) =>
    candidate === database;
  const resolveArchivedCitation = jest.fn(async () => undefined);
  const props = {
    active: true,
    store,
    ownership: owner,
    services: { ...f.services, resolveArchivedCitation },
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  const body = 'health-summary-card';
  const citation = 'overview-artifact-health-summary-section-0-citation-0';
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
    await store.synchronizeModel();
    const seed = await render(
      <Summary {...props} openStorage={f.openStorage} />,
    );
    await fireEvent.press(
      screen.getByTestId('overview-artifact-health-summary-create'),
    );
    expect(await screen.findByTestId(body)).toBeVisible();
    await seed.unmount();
    await storage.continuousSession(
      model,
      'startup',
      new Date(now).toISOString(),
      controller.signal,
    );
    const openStorage = async () =>
      createOverviewHealthSummaryStorage(
        database,
        createConversationProjectionReaders(database, async () => {}),
        isCurrentDatabase,
      );
    // The fixture seeds through a second adapter. Refresh the canonical
    // schema receipt before capturing the startup read's mutation epoch.
    await ensureConversationArtifactSchema(database);
    const reads = jest.spyOn(overviewSummary, 'readOverviewHealthSummary');
    scene.status('pending');
    // Storage and the selected session may be ready before AppState is active.
    AppState.currentState = 'inactive';
    const reports = await readStartupOverviewReports({
      database,
      isCurrentDatabase,
      signal: controller.signal,
      selected: new Set(['summary']),
    });
    AppState.currentState = 'active';
    scene.status('ready');
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reports.summary.status).toBe('ready');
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
          <Summary {...props} openStorage={openStorage} />
        ) : (
          <Preview differentSession={differentSession} />
        )}
      </StartupOverviewReportInputs.Provider>
    );
    const view = await render(draw(false));
    try {
      expect(screen.getByTestId(body)).toBeVisible();
      // The preview shows the saved source label as an inert chip.
      expect(screen.getByTestId(citation)).toBeDisabled();
      // Without an exact live owner the result is not handed off, but the
      // first display stays until the live widget settles its own read.
      await view.rerender(draw(false, true));
      expect(screen.getByTestId(body)).toBeVisible();
      expect(screen.getByTestId(citation)).toBeDisabled();
      // An unrelated commit before handoff does not force another read.
      await database.execute('CREATE TABLE synthetic_unrelated (v INTEGER)');
      sql.mockClear();
      transactions.mockClear();
      await view.rerender(draw(true));
      const liveBody = await screen.findByTestId(body);
      expect(liveBody).toBeVisible();
      expect(reads).toHaveBeenCalledTimes(1);
      expect(sql.mock.calls.map(([statement]) => statement)).toEqual([]);
      expect(transactions).not.toHaveBeenCalled();
      const target = reports.handoff?.summary?.target;
      expect(target?.turnId).toBeTruthy();
      await fireEvent.press(screen.getByTestId(citation));
      expect(resolveArchivedCitation).toHaveBeenCalledWith(
        target,
        0,
        expect.anything(),
      );
      for (const phase of ['inactive', 'background', 'active'] as const) {
        await act(async () => {
          app.move(phase);
          protection.phase();
        });
        expect(screen.getByTestId(body)).toBe(liveBody);
        expect(liveBody).toBeVisible();
      }
      expect(reads).toHaveBeenCalledTimes(1);
      const summaryId = target?.summary?.id;
      if (!summaryId) throw new Error('Missing the handed-off summary ID.');
      await act(async () => {
        await database.execute(
          'DELETE FROM symptom_summary_runs WHERE id = ?',
          [summaryId],
        );
        // Product deletion paths notify after commit.
        notifyLocalSourceDeleted();
      });
      await waitFor(() => expect(screen.queryByTestId(body)).toBeNull());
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
});
