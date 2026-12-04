import { conversationMessageTimestampNow } from '../../src/ragConversation/conversationMessageTimestamp';
import { createConversationSessions } from '../../src/ragConversation/conversationSessions';
import { savedHistoryTranscript } from '../../src/ragConversation/conversationSavedHistoryDisplay';
import { createConversationTimestampHistoryFixture } from '../conversationTimestampHistoryFixture';

test('selects the two synthetic turns from the read-only History projection', async () => {
  const store = createConversationSessions(
    createConversationTimestampHistoryFixture(),
  );
  try {
    await store.loadHistory();
    const initial = store.getSnapshot();
    const archived = initial.sessions.find(row => row.id !== initial.activeId);
    expect(archived?.id).toBe(2);
    store.select(archived!.id);
    const selected = store.getSnapshot();
    expect(selected.activeId).toBe(archived!.id);
    const row = selected.sessions.find(
      session => session.id === selected.activeId,
    )!;
    expect(row.restoreFailed).toBe(false);
    expect(row.messages).toEqual([]);
    const transcript = savedHistoryTranscript(
      row.savedHistoryDisplay ?? [],
      row.messages,
    );
    expect(
      transcript.map(message => {
        const original =
          message.delivery?.submittedAt ?? message.answerCreatedAt!;
        const originalTime = new Date(original);
        expect(conversationMessageTimestampNow(original, 0)).toBe(
          new Date(2035, 0, 6, 12).getTime(),
        );
        return [
          message.role,
          message.content,
          message.savedHistoryDisplayOnly,
          [
            originalTime.getDate(),
            originalTime.getHours(),
            originalTime.getMinutes(),
          ],
        ];
      }),
    ).toEqual([
      ['user', 'Older saved question', true, [2, 9, 15]],
      ['assistant', 'Older saved answer', true, [3, 9, 25]],
      ['user', 'Recent saved question', true, [6, 9, 15]],
      ['assistant', 'Recent saved answer', true, [6, 9, 25]],
    ]);
    expect(conversationMessageTimestampNow(new Date(0).toISOString(), 0)).toBe(
      0,
    );
  } finally {
    store.dispose();
  }
});
