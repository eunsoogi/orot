import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, View } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

const mockSummaryCreate = { press: undefined as (() => void) | undefined };
jest.mock('../../layout/AppButton', () => {
  const actual = jest.requireActual<typeof import('../../layout/AppButton')>(
    '../../layout/AppButton',
  );
  return {
    ...actual,
    AppButton(props: React.ComponentProps<typeof actual.AppButton>) {
      if (props.testID === 'overview-artifact-health-summary-create')
        mockSummaryCreate.press = props.onPress;
      return <actual.AppButton {...props} />;
    },
  };
});

function Mounted(props: OverviewHealthSummaryOwner) {
  return <View>{useOverviewHealthSummaryArtifact(props)}</View>;
}

test('settled Summary survives ordinary return without SQL reopen but loses its exact protected owner on deletion', async () => {
  const f = await overviewHealthSummaryFixture();
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const scene = installOverviewNativeSceneFixture();
  scene.status('pending');
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  const notify = (event: ConversationExecutionEvent) => {
    for (const listener of [...listeners]) listener(event);
  };
  let phase: 'active' | 'background' = 'active';
  let available = true;
  const protectedDataAvailable = jest.fn(async () => available);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => phase,
    protectedDataAvailable,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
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
  const view = await render(
    <Mounted
      active
      ownership={ownership}
      store={store}
      services={f.services}
      openStorage={openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  const create = 'overview-artifact-health-summary-create';
  const body = 'health-summary-card';
  const hidden = { includeHiddenElements: true };
  const pause = () =>
    act(async () => {
      scene.status('pending');
      phase = 'background';
      notify({ kind: 'phase' });
      app.move('background');
    });
  try {
    expect(openStorage).not.toHaveBeenCalled();
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => scene.status('ready'));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const displayed = await screen.findByTestId(body);
    expect(displayed).toBeVisible();
    const reads = openStorage.mock.calls.length;
    const readSaved = jest.spyOn(storage, 'readSessionPresentationMany');
    let releaseTap: ((allowed: boolean) => void) | undefined;
    protectedDataAvailable.mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          releaseTap = resolve;
        }),
    );
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    // Keep the pending tap's Promise out of the act boundary so the test
    // can drive a full away-and-return before native resolves the request.
    await act(async () => {
      expect(mockSummaryCreate.press).toBeDefined();
      mockSummaryCreate.press?.();
    });
    expect(releaseTap).toBeDefined();
    await pause();
    await act(async () => {
      phase = 'active';
      app.move('active');
    });
    expect(screen.getByTestId(body, hidden)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(
      screen.getByTestId('overview-artifact-health-summary'),
    ).toBeVisible();
    expect(screen.getByTestId(create, hidden)).toBeDisabled();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    await act(async () => {
      scene.status('ready');
    });
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    await act(async () => releaseTap?.(true));
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    expect(openStorage).toHaveBeenCalledTimes(reads);
    await act(async () => notify({ kind: 'protectedData', available: true }));
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(readSaved).not.toHaveBeenCalled();
    await pause();
    await act(async () => {
      phase = 'active';
      app.move('active');
      scene.status('denied');
    });
    expect(screen.getByTestId(body)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openStorage).toHaveBeenCalledTimes(reads);
    expect(readSaved).not.toHaveBeenCalled();
    await pause();
    await act(async () => {
      available = false;
      scene.status('denied');
      scene.lock();
      notify({ kind: 'protectedData', available });
    });
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => {
      phase = 'active';
      notify({ kind: 'foreground' });
      app.move('active');
    });
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => {
      available = true;
      scene.status('ready');
      notify({ kind: 'protectedData', available });
    });
    expect(await screen.findByTestId(body)).toBeVisible();
    const afterUnlock = openStorage.mock.calls.length;
    const lease = store.savedReportLease(store.getSnapshot().activeId);
    if (!lease) throw new Error('Expected the visible Summary owner.');
    const turnId = await storage.newestSummaryId?.(lease);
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
    });
    expect(screen.queryByTestId(body, hidden)).toBeNull();
    await act(async () => {
      phase = 'active';
      scene.status('ready');
      notify({ kind: 'foreground' });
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
});
