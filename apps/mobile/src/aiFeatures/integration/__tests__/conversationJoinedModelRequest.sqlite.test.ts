import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationSender } from '../../../ragConversation/conversationSessionTypes';
import {
  minute,
  modelA,
  modelB,
  saveTurn,
  signal,
} from '../../../storage/testSupport/joinedConversationFixture';
import { conversationHistoryPageOption } from '../conversationHistoryPageOption';
import { loadConversationHistory } from '../conversationHistorySources';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';
import { quarantinedHistoryFixture } from '../testSupport/quarantinedHistoryFixture';

/** Send one message after a model change and return all conversation content
 * the sender and the history reader receive for that request. */
async function requestContent(options: {
  turns: number;
  earlier: boolean;
  read: boolean;
}) {
  const f = await quarantinedHistoryFixture();
  let store: ReturnType<typeof createConversationSessions> | undefined;
  try {
    const first = await f.storage.continuousSession(
      modelA,
      'epoch-a',
      minute(0),
      signal,
    );
    if (options.earlier)
      for (let i = 0; i < 12; i++)
        await saveTurn(
          f.storage,
          first.id,
          `earlier-${i}`,
          minute(i),
          i === 5 ? 'interrupted' : 'complete',
        );
    const current = await f.storage.continuousSession(
      modelB,
      'epoch-b',
      minute(20),
      signal,
    );
    expect(current.id).not.toBe(first.id);
    for (let i = 0; i < options.turns; i++)
      await saveTurn(f.storage, current.id, `current-${i}`, minute(20 + i));

    let shown = 0;
    if (options.read) {
      const read = conversationJoinedHistoryOption(f.open);
      let cursor: Parameters<typeof read>[1];
      do {
        const page = await read(signal, cursor);
        shown += page.entries.length;
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    }

    let sequence = 0;
    store = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: f.open,
        createId: () => `sent-${++sequence}`,
        now: () => minute(59),
      }),
      restoreSession: async () => [],
      restoreSessionPage: conversationHistoryPageOption(f.input, f.open),
      readPlainContextPage: f.storage.readPlainContextPage,
      useProtectedPromptHistory: true,
      continuousSession: async () => ({ ...current, model: modelB }),
    });
    await store.synchronizeModel();
    const data = await f.input.loadLocalData();
    const send = jest.fn<
      ReturnType<ConversationSender>,
      Parameters<ConversationSender>
    >(async () => ({ status: 'insufficient' }));
    await store.sendPrompt(
      store.getSnapshot().activeId,
      'Synthetic new question',
      send,
    );
    expect(send).toHaveBeenCalledTimes(1);
    const [question, messages, , observer] = send.mock.calls[0]!;
    const history = await loadConversationHistory({
      messages,
      retainedHistory: observer?.retainedHistory,
      session: observer?.retentionSession,
      data,
      registry: f.input.registry,
      signal,
      recoverImplicitHistory: false,
    });
    const strict = await f.storage.readProtectedPromptHistoryWindow(
      current.id,
      current.version,
      (observer?.retainedHistory ?? []).map(turn => turn.id),
      signal,
    );
    return {
      shown,
      content: JSON.stringify({
        question,
        messages,
        session: observer?.retentionSession,
        retained: observer?.retainedHistory,
        history,
        strict: strict?.turns,
      }),
    };
  } finally {
    store?.dispose();
    f.close();
  }
}

// A short conversation leaves room that an earlier one could fill.
test.each([1, 12])(
  'a model request after %d turns is the same with and without earlier conversations and their reading',
  async turns => {
    const alone = await requestContent({ turns, earlier: false, read: false });
    const read = await requestContent({ turns, earlier: true, read: true });
    // The reading did reach the earlier conversation.
    expect(read.shown).toBeGreaterThanOrEqual(turns + 12);
    expect(read.content).toContain(`current-${turns - 1}`);
    expect(read.content).toBe(alone.content);
    expect(read.content).not.toContain('earlier-');
  },
);
