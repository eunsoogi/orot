import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Button, View } from 'react-native';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
} from '../../navigation/useNavigationPrimaryAction';
import { ConversationHistoryListPane } from '../ConversationHistoryListPane';
import { ConversationHistoryContent } from '../ConversationHistoryScreen';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

test('moves creation to the dock and hides the duplicate page button', async () => {
  const create = jest.fn();
  function Fixture() {
    const { host, actions } = useNavigationPrimaryActionHost('history');
    return (
      <NavigationPrimaryActionContext.Provider value={host}>
        <ConversationHistoryListPane
          deletion={null}
          rows={[]}
          onCreateSession={create}
          onDeleteSession={jest.fn()}
          onSelectSession={jest.fn()}
        />
        <View>
          {actions.map(action => (
            <Button
              key={action.id}
              title={action.label}
              testID={`dock-${action.id}`}
              disabled={action.disabled}
              onPress={() => {
                action.onPress();
              }}
            />
          ))}
        </View>
      </NavigationPrimaryActionContext.Provider>
    );
  }
  await render(<Fixture />);
  expect(screen.queryByTestId('conversation-history-new')).toBeNull();
  expect(screen.getByTestId('conversation-history-header')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('dock-new-history-session'));
  expect(create).toHaveBeenCalledTimes(1);
});

test('History submits the exact hidden entry only from the destructive alert action', async () => {
  const fixture = await healthContextFixture();
  const storage = createConversationArtifactStorage(fixture.database);
  let next = 0;
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => 'alert-fixture-' + ++next,
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({
    retention,
    restoreSession: async () => [],
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const confirm = jest.spyOn(store, 'confirmRemove').mockResolvedValue();
  try {
    const first = store.getSnapshot().activeId;
    store.create();
    const second = store.getSnapshot().activeId;
    for (const [id, question] of [
      [first, '비공개 첫 번째 질문'],
      [second, '비공개 두 번째 질문'],
    ] as const) {
      const durableId = 'retained-' + id;
      await storage.createSession(durableId, await storage.currentGeneration());
      await retention.attachExisting(id, durableId, 0);
      store.setDraft(id, question);
      await store.send(id, async () => ({
        status: 'answer',
        answer: '답변',
        citations: [],
      }));
      expect(
        store.getSnapshot().sessions.find(row => row.id === id)?.title,
      ).toBe(question);
      await store.remove(id);
    }
    const pending = store.getSnapshot().deleted;
    expect(pending?.session.id).toBe(second);
    await render(
      <ConversationHistoryContent store={store} onBack={jest.fn()} />,
    );
    await fireEvent.press(
      screen.getByTestId('conversation-history-confirm-delete'),
    );
    expect(confirm).not.toHaveBeenCalled();
    const [title, secondMessage, actions] = alert.mock.calls[0]!;
    expect(title).toBe('영구 삭제');
    expect(secondMessage?.split('\n\n')).toEqual([
      expect.stringContaining('대화 ' + second + '번'),
      '이 대화와 앱에서 이 대화에만 보관된 첨부 파일을 영구 삭제해요. 삭제 후에는 복구할 수 없어요.',
    ]);
    expect(secondMessage).not.toContain('비공개');
    expect(actions?.find(action => action.style === 'cancel')).toEqual({
      text: '취소',
      style: 'cancel',
    });
    expect(confirm).not.toHaveBeenCalled();
    actions?.find(action => action.style === 'destructive')?.onPress?.();
    expect(confirm).toHaveBeenCalledWith(pending);
    await act(() => store.undoRemove());
    await fireEvent.press(
      screen.getByTestId('conversation-history-confirm-delete'),
    );
    const firstMessage = alert.mock.calls[1]?.[1];
    expect(firstMessage).toContain('대화 ' + first + '번');
    expect(firstMessage).not.toContain('비공개');
    expect(firstMessage).not.toBe(secondMessage);
    alert.mock.calls[1]?.[2]
      ?.find(action => action.style === 'destructive')
      ?.onPress?.();
    expect(confirm.mock.calls[1]?.[0].session.id).toBe(first);
  } finally {
    alert.mockRestore();
    store.dispose();
    fixture.close();
  }
});

test('History offers only Undo when the hidden lease never had a stored row', async () => {
  const fixture = await healthContextFixture();
  const storage = createConversationArtifactStorage(fixture.database);
  const owner = {
    ...storage,
    createSession: jest.fn().mockRejectedValue(new Error('create failed')),
  };
  const retention = createConversationSessionRetention({
    openStorage: async () => owner,
    createId: () => 'synthetic-uncreated-history-entry',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({ retention });
  const id = store.getSnapshot().activeId;
  const finalize = jest.spyOn(owner, 'finalizeHiddenSession');
  try {
    await expect(
      retention.beginSession(id, new AbortController().signal),
    ).rejects.toThrow('create failed');
    await store.remove(id);
    expect(store.getSnapshot().deleted?.handle?.version).toBeNull();
    await render(
      <ConversationHistoryContent store={store} onBack={jest.fn()} />,
    );
    expect(
      screen.queryByTestId('conversation-history-confirm-delete'),
    ).toBeNull();
    await fireEvent.press(screen.getByTestId('conversation-history-undo'));
    expect(store.getSnapshot().deleted).toBeNull();
    expect(store.getSnapshot().sessions.some(row => row.id === id)).toBe(true);
    expect(finalize).not.toHaveBeenCalled();
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
  } finally {
    store.dispose();
    fixture.close();
  }
});

test('History describes only conversation deletion when there is no archive lease', async () => {
  const retention = createConversationSessionRetention({
    openStorage: async () => {
      throw new Error('Archive unavailable');
    },
    createId: () => 'unused',
    now: () => '2026-12-03T00:00:00.000Z',
  });
  const store = createConversationSessions({ retention });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await store.remove(store.getSnapshot().activeId);
    expect(store.getSnapshot().deleted?.handle).toBeNull();
    await render(
      <ConversationHistoryContent store={store} onBack={jest.fn()} />,
    );
    await fireEvent.press(
      screen.getByTestId('conversation-history-confirm-delete'),
    );
    expect(alert.mock.calls[0]?.[1]?.split('\n\n')).toEqual([
      expect.stringContaining('대화 1번'),
      '이 대화를 영구 삭제해요. 삭제 후에는 복구할 수 없어요.',
    ]);
  } finally {
    alert.mockRestore();
    store.dispose();
  }
});
