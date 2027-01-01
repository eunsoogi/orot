import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

const create = 'overview-create-possibility';
const recover = 'overview-possibility-create-recover';
const reload = 'overview-possibility-reload';
const reason = 'overview-possibility-create-blocked';
const readError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';

/** #3150 (QA): an advanced legacy lease and a transient history failure while the
 * conversation selection refreshes its lease. A restore retry alone leaves
 * the lease refresh pending, so the widget offers the conversation selection
 * retry that clears it, never a saved-report re-read that cannot. */
test('a conversation lease refresh after a legacy lease advance and transient restore failure recovers in one action', async () => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { sessionOptions, Screen, database, openDatabase } =
    await openFixture(fixture);
  const base = sessionOptions();
  let selectedVersion = 0;
  let failPage = false;
  const store = createConversationSessions({
    ...base,
    continuousSession: async () => ({
      ...(await base.continuousSession()),
      version: selectedVersion,
    }),
    restoreSessionPage: async () => {
      if (failPage) throw new Error('Synthetic transient history failure');
      return base.restoreSessionPage();
    },
  });
  const { send } = stockSender(fixture);
  let unmount: (() => Promise<void>) | undefined;
  try {
    const id = await store.attachExisting('selected', 0, now);
    if (id === undefined) throw new Error('Missing synthetic session');
    ({ unmount } = await render(<Screen store={store} send={send} />));
    expect(
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      ),
    ).toBeVisible();
    await act(async () => {
      const lease = store.savedReportLease(id)!;
      // An older database can carry an already-advanced active session lease.
      selectedVersion = lease.version + 2;
      await database.execute(
        'UPDATE conversation_artifact_sessions SET version = ? WHERE id = ?',
        [selectedVersion, lease.id],
      );
    });
    failPage = true;
    await act(async () => {
      await store.synchronizeModel(true).catch(() => {});
    });
    failPage = false;
    const row = () => store.getSnapshot().sessions.find(s => s.id === id)!;
    await waitFor(() => expect(row().leaseRefreshRequired).toBe(true));
    expect(screen.getByTestId(create)).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '대화 연결을 다시 확인하면 만들 수 있어요.',
    );
    expect(screen.queryByText(readError)).toBeNull();
    // One recovery, the one that clears the state; no saved-report re-read.
    expect(screen.queryByTestId(reload)).toBeNull();
    const reads = openDatabase.mock.calls.length;
    await fireEvent.press(screen.getByTestId(recover));
    await waitFor(() => expect(row().leaseRefreshRequired).toBeFalsy());
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(screen.queryByTestId(reason)).toBeNull();
    expect(screen.queryByTestId(recover)).toBeNull();
    expect(openDatabase.mock.calls.length).toBeGreaterThan(reads);
    await fireEvent.press(screen.getByTestId(create));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});

/** #3150 (QA P2): a saved-report read still in progress does not lock the
 * separate request, and no reason or recovery shows for it. */
test('a pending saved-report read leaves the request available', async () => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, openDatabase } =
    await openFixture(fixture);
  let open: (() => void) | undefined;
  openDatabase.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        open = () => resolve(database);
      }),
  );
  const { send } = stockSender(fixture);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    // A read still open after the shared delay shows its loading line.
    expect(
      await screen.findByText('저장한 질병 가능성 보고서를 확인하고 있어요.'),
    ).toBeVisible();
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(screen.queryByTestId(reason)).toBeNull();
    expect(screen.queryByTestId(recover)).toBeNull();
    expect(screen.queryByTestId(reload)).toBeNull();
    await fireEvent.press(screen.getByTestId(create));
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => open?.());
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});
