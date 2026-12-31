import '../testSupport/mockDirectPhotoPorts';
import { useSyncExternalStore } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationOwnedComposer } from '../ConversationOwnedComposer';
import { ReferencePickerEnabled } from '../ConversationReferenceActions';
import { createConversationSessions } from '../conversationSessions';

async function start() {
  const check = Promise.withResolvers<never>();
  const store = createConversationSessions({
    continuousSession: () => check.promise,
  });
  function Host() {
    const { sessions, activeId } = useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
    );
    return (
      <ReferencePickerEnabled.Provider value>
        <ConversationOwnedComposer
          session={sessions.find(item => item.id === activeId)!}
          store={store}
          controls={{
            photo: {
              status: 'empty',
              hasPhoto: false,
              pickerDisabled: false,
              cleanupPending: false,
              cleanupOwner: undefined,
              isCleanupCurrent: () => false,
              deliveryReady: false,
              deliveryMode: 'ocr',
              onSelect: jest.fn(),
              onRemove: jest.fn(),
              onRetryCleanup: jest.fn(),
            },
            status: '',
            trailingAction: undefined,
          }}
          referenceRevision={1}
          compact
          preflightError=""
          onSend={jest.fn()}
        />
      </ReferencePickerEnabled.Provider>
    );
  }
  await render(<Host />);
  const drawn = () => JSON.stringify(screen.toJSON());
  const before = drawn();
  await act(() => {
    store.synchronizeModel().catch(() => {});
  });
  const pending = () => store.getSnapshot().sessions[0]?.modelSelectionPending;
  const finish = () =>
    act(async () => check.reject(new Error('Synthetic model check')));
  return { store, before, drawn, pending, finish };
}
const attach = () => screen.getByRole('button', { name: '첨부 항목 선택' });

test('the model check after a start changes nothing drawn', async () => {
  const f = await start();
  expect(f.pending()).toBe(true);
  expect(f.drawn()).toBe(f.before);
  await f.finish();
  expect(f.pending()).toBe(false);
  expect(f.drawn()).toBe(f.before);
  f.store.dispose();
});

test('a press during the model check opens the menu once after it', async () => {
  const f = await start();
  await fireEvent.press(attach());
  expect(screen.queryByTestId('conversation-attachment-sheet')).toBeNull();
  await f.finish();
  expect(screen.getAllByTestId('conversation-attachment-sheet')).toHaveLength(
    1,
  );
  expect(screen.getByRole('button', { name: /^녹음/ })).toBeEnabled();
  f.store.dispose();
});
