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
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

const readError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
const create = 'overview-create-possibility';
const blocked = 'overview-possibility-create-blocked';

/** #3150: a failed saved-report read (the archive open itself, or a read
 * after it) never locks the separate request for a new report. */
test.each(['archive open', 'saved read'] as const)(
  'a %s failure keeps the new-report request working: one tap starts one request, it locks while running, and retries after an error',
  async failure => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    // Setup writes succeed; only reads after attaching the session fail.
    let failing = false;
    const base = fixture.database;
    const reject = (sql: string) =>
      failing && failure === 'saved read' && /possibilityOriginal/.test(sql)
        ? Promise.reject(new Error('Synthetic saved read failure'))
        : undefined;
    const { newStore, Screen, database, openDatabase } = await openFixture({
      ...fixture,
      database: {
        ...base,
        execute: (sql: string, args?: never) =>
          reject(sql) ?? base.execute(sql, args),
        transaction: operation =>
          base.transaction(tx =>
            operation({
              ...tx,
              execute: (sql: string, args?: never) =>
                reject(sql) ?? tx.execute(sql, args),
            }),
          ),
      } as typeof base,
    });
    if (failure === 'archive open')
      openDatabase.mockImplementation(async () => {
        if (failing) throw new Error('Synthetic archive open failure');
        return database;
      });
    const { send } = stockSender(fixture);
    const stock = send.getMockImplementation()!;
    let release: (() => void) | undefined;
    send
      .mockImplementationOnce(async () => {
        throw new Error('Synthetic generation failure');
      })
      .mockImplementationOnce(async (...args) => {
        await new Promise<void>(resolve => {
          release = resolve;
        });
        return stock(...args);
      });
    const store = newStore();
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session');
      failing = true;
      ({ unmount } = await render(<Screen store={store} send={send} />));
      expect(await screen.findByText(readError)).toBeVisible();
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      expect(screen.queryByTestId(blocked)).toBeNull();

      // A generation error leaves the request available for a retry.
      await fireEvent.press(screen.getByTestId(create));
      expect(send).toHaveBeenCalledTimes(1);
      const row = () =>
        store.getSnapshot().sessions.find(session => session.id === id);
      await waitFor(() => expect(row()?.busy).toBe(false));
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

      // The retry starts exactly one request and locks while it runs.
      failing = false;
      await fireEvent.press(screen.getByTestId(create));
      await fireEvent.press(screen.getByTestId(create));
      expect(send).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.getByTestId(create)).toBeDisabled());
      await fireEvent.press(screen.getByTestId(create));
      expect(send).toHaveBeenCalledTimes(2);
      await act(async () => release?.());
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(screen.queryByText(readError)).toBeNull();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      await unmount?.();
      store.dispose();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);

test('reloading after a failed saved read reads again without generating', async () => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, openDatabase } =
    await openFixture(fixture);
  openDatabase.mockRejectedValueOnce(new Error('Synthetic one-off failure'));
  const { send } = stockSender(fixture);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    expect(await screen.findByText(readError)).toBeVisible();
    openDatabase.mockImplementation(async () => database);
    await fireEvent.press(screen.getByTestId('overview-possibility-reload'));
    expect(await screen.findByText(empty)).toBeVisible();
    expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});

test('a conversation that cannot take a request says why and how to recover', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const store = createConversationSessions({
    continuousSession: async () => {
      throw new Error('Synthetic selection failure');
    },
  });
  const send = jest.fn();
  const openDatabase = jest.fn(async () => {
    throw new Error('An unavailable session cannot open the archive');
  });
  const isCurrent = () => true;
  const isCurrentDatabase = () => false;
  function Overview() {
    const artifact = useOverviewPossibilityArtifact({
      store,
      active: true,
      isCurrent,
      openDatabase,
      isCurrentDatabase,
      send,
    });
    return <OverviewPossibilityArtifact artifact={artifact} />;
  }
  try {
    await store.synchronizeModel();
    const view = await render(<Overview />);
    try {
      // The conversation error replaces the saved-read error, with its own
      // recovery as the only secondary action.
      expect(screen.queryByText(readError)).toBeNull();
      expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
      expect(screen.queryByText(/아직 저장된 질병 가능성/)).toBeNull();
      expect(openDatabase).not.toHaveBeenCalled();
      expect(screen.getByTestId(create)).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent(
        '사용할 모델을 확인하지 못해 지금은 만들 수 없어요.',
      );
      await fireEvent.press(screen.getByTestId(create));
      expect(send).not.toHaveBeenCalled();
      // The conversation screen's own model retry, not a generation.
      const retry = jest
        .spyOn(store, 'synchronizeModel')
        .mockResolvedValue(undefined as never);
      await fireEvent.press(
        screen.getByTestId('overview-possibility-create-recover'),
      );
      expect(retry).toHaveBeenCalledWith(true);
      expect(send).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    store.dispose();
    AppState.currentState = previous;
  }
});

test.each(['healthy', 'failed'] as const)(
  'an unsent conversation draft never blocks the request and stays as typed (%s saved read)',
  async read => {
    const fixture = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, openDatabase } = await openFixture(fixture);
    if (read === 'failed')
      openDatabase.mockRejectedValueOnce(
        new Error('Synthetic saved read failure'),
      );
    const { send } = stockSender(fixture);
    const store = newStore();
    let unmount: (() => Promise<void>) | undefined;
    try {
      const id = await store.attachExisting('selected', 0, now);
      if (id === undefined) throw new Error('Missing synthetic session');
      await act(async () => store.setDraft(id, 'synthetic unsent text'));
      ({ unmount } = await render(<Screen store={store} send={send} />));
      expect(
        await screen.findByText(read === 'failed' ? readError : empty),
      ).toBeVisible();
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      expect(screen.queryByTestId(blocked)).toBeNull();
      await fireEvent.press(screen.getByTestId(create));
      expect(send).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(send).toHaveBeenCalledTimes(1);
      const row = store.getSnapshot().sessions.find(item => item.id === id);
      expect(row?.draft).toBe('synthetic unsent text');
    } finally {
      await unmount?.();
      store.dispose();
      AppState.currentState = previous;
      fixture.close();
    }
  },
);
