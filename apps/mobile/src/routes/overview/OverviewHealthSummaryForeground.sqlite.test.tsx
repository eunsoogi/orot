import '../../../test-support/mocks/conversationExecution';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, View } from 'react-native';
import { installReportProtection } from './testSupport/summaryProtection';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { monitorOverviewCreate } from './testSupport/overviewCreateContinuity';
import { OverviewReportDetailContext } from './OverviewReportNavigation';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

function Mounted(props: OverviewHealthSummaryOwner) {
  return <View>{useOverviewHealthSummaryArtifact(props)}</View>;
}

test.each([false, true])(
  'Summary actions and body survive switching, and deletion retires the exact owner (detail %s)',
  checkHealthSummary,
);

async function checkHealthSummary(detail: boolean) {
  const f = await overviewHealthSummaryFixture();
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const scene = installOverviewNativeSceneFixture();
  scene.status('pending');
  const native = installReportProtection();
  const { probe: protectedDataAvailable } = native;
  // Use the actual archive on a guarded handle to this fixture's existing DB.
  // A caller that supplies only payload data cannot mint a retained receipt.
  const database = guardedNativeDatabase(f.database);
  await ensureConversationArtifactSchema(database);
  const stamp = (candidate: typeof database) => candidate === database;
  const storage = createOverviewHealthSummaryStorage(
    database,
    createConversationArtifactStorage(database, stamp),
    stamp,
  );
  const openStorage = jest.fn(async () => storage);
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  const action = monitorOverviewCreate(app, native, scene);
  const view = await render(
    <OverviewReportDetailContext.Provider value={detail}>
      <Mounted
        active
        ownership={ownership}
        store={store}
        services={f.services}
        openStorage={openStorage}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />
    </OverviewReportDetailContext.Provider>,
    { wrapper: action.wrapper },
  );
  const create = 'overview-artifact-health-summary-create';
  const body = 'health-summary-card';
  const hidden = { includeHiddenElements: true };
  const pause = () =>
    act(async () => {
      scene.status('pending');
      native.phase('background');
      app.move('background');
    });
  try {
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => scene.status('ready'));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    const checks = protectedDataAvailable.mock.calls.length;
    const opened = openStorage.mock.calls.length;
    await action.check(create);
    expect(protectedDataAvailable).toHaveBeenCalledTimes(checks);
    expect(openStorage).toHaveBeenCalledTimes(opened);
    await fireEvent.press(screen.getByTestId(create));
    const displayed = await screen.findByTestId(body);
    expect(displayed).toBeVisible();
    const reads = openStorage.mock.calls.length;
    const readSaved = jest.spyOn(storage, 'readSessionPresentationMany');
    const probes = protectedDataAvailable.mock.calls.length;
    await action.check(create, () => {
      expect(screen.getByTestId(body)).toBe(displayed);
      expect(displayed).toBeVisible();
    });
    await pause();
    await act(async () => {
      native.phase('active', false);
      app.move('active');
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(
      screen.getByTestId('overview-artifact-health-summary'),
    ).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    await act(async () => {
      scene.status('ready');
    });
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    expect(openStorage).toHaveBeenCalledTimes(reads);
    await act(async () => native.protect(true));
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(readSaved).not.toHaveBeenCalled();
    await pause();
    await act(async () => {
      native.phase('active', false);
      app.move('active');
      scene.status('denied');
    });
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(readSaved).not.toHaveBeenCalled();
    await pause();
    await act(async () => {
      native.protect(false, () => {
        scene.status('denied');
        scene.lock();
      });
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    await act(async () => {
      native.phase('active');
      app.move('active');
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    await act(async () => {
      native.protect(true, () => scene.status('ready'));
    });
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(readSaved).not.toHaveBeenCalled();
    expect(protectedDataAvailable).toHaveBeenCalledTimes(probes);
    const afterUnlock = openStorage.mock.calls.length;
    const lease = store.savedReportLease(store.getSnapshot().activeId);
    if (!lease) throw new Error('Expected the visible Summary owner.');
    const turnId = (await storage.newestSummary?.(lease))?.id;
    if (!turnId) throw new Error('Expected the exact persisted Summary turn.');
    const [row] = await storage.readSessionPresentationMany(
      lease.id,
      lease.version,
      [turnId],
    );
    if (row?.status !== 'complete' || !row.healthSummary)
      throw new Error('Expected the admitted saved Summary.');
    const summaryId = row.healthSummary.reference.summaryId;
    expect(row.id).toBe(turnId);
    expect(row.sessionId).toBe(lease.id);
    expect(row.healthSummary.analysis.savedSummary?.status).toBe('saved');
    await pause();
    await act(async () => {
      await database.execute('DELETE FROM symptom_summary_runs WHERE id = ?', [
        summaryId,
      ]);
      // Product deletion paths notify after commit; a committed write
      // alone no longer re-reads the displayed report.
      notifyLocalSourceDeleted();
    });
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => {
      scene.status('ready');
      native.phase('active');
      app.move('active');
    });
    await waitFor(() =>
      expect(openStorage.mock.calls.length).toBeGreaterThan(afterUnlock),
    );
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
    scene.restore();
    app.restore();
    AppState.currentState = original;
  }
}
