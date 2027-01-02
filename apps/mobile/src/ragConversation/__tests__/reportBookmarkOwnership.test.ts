import { AppState } from 'react-native';
import { createConversationSessions } from '../conversationSessions';
import { captureReportBookmarkOwner } from '../reportBookmarkOwnership';

test('editing and restoring the typed request cannot revive a report bookmark', () => {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  const lease = jest.spyOn(store, 'savedReportLease').mockReturnValue({
    id: 'synthetic-session',
    version: 0,
  });
  store.setDraft(id, 'Synthetic bookmark request.');
  const owner = captureReportBookmarkOwner({ store, sessionId: id });
  try {
    expect(owner.current()).toBe(true);
    store.setDraft(id, 'Different draft.');
    store.setDraft(id, 'Synthetic bookmark request.');
    expect(owner.current()).toBe(false);
  } finally {
    owner.close();
    lease.mockRestore();
    store.dispose();
    AppState.currentState = original;
  }
});

test.each([undefined, 'A new question.', 'Synthetic bookmark request.'])(
  'a saved command follows the composer across conversations, preserving an edit to %s',
  edit => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const store = createConversationSessions({
      continuousSession: async () => {
        throw new Error('The save already owns its selection.');
      },
    });
    const original = store.getSnapshot().activeId;
    jest.spyOn(store, 'savedReportLease').mockReturnValue({
      id: 'synthetic-session',
      version: 0,
    });
    const command = 'Synthetic bookmark request.';
    store.setDraft(original, command);
    const owner = captureReportBookmarkOwner({
      store,
      sessionId: original,
      sent: true,
    });
    try {
      store.create();
      const other = store.getSnapshot().activeId;
      if (edit !== undefined) {
        store.setDraft(other, 'Different input');
        store.setDraft(other, edit);
      }
      expect(owner.current()).toBe(true);
      owner.clearCommand();
      store.select(original);
      expect(
        store.getSnapshot().sessions.find(({ id }) => id === original)?.draft,
      ).toBe(edit ?? '');
    } finally {
      owner.close();
      store.dispose();
      AppState.currentState = previous;
    }
  },
);
