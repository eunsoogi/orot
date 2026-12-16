import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { savedHistoryTranscript } from '../../../ragConversation/conversationSavedHistoryDisplay';
import {
  saveTurn,
  sessionsFor,
  time,
} from '../testSupport/listedHistoryFixture';

jest.setTimeout(120_000);

type Store = ReturnType<typeof sessionsFor>;
const row = (store: Store, durableId: string) =>
  store
    .getSnapshot()
    .sessions.find(
      item =>
        item.listed?.id === durableId ||
        store.toolSourceSessionId(item.id) === durableId,
    )!;
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 100 && !check(); attempt++)
    await new Promise(resolve => setTimeout(resolve, 10));
  expect(check()).toBe(true);
}
async function open(store: Store, durableId: string) {
  const id = row(store, durableId).id;
  store.select(id);
  await until(() => {
    const session = store.getSnapshot().sessions.find(item => item.id === id);
    return Boolean(session && !session.listed && !session.restoring);
  });
  return store.getSnapshot().sessions.find(item => item.id === id)!;
}

const long = 'How did my sleep change after the new evening medication?';

test('a saved conversation shows the same title in History and once open, after a relaunch too', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const generation = await storage.currentGeneration();
    await storage.createSession('saved-a', generation);
    await saveTurn(storage, 'saved-a', 'a-0', 1, long);
    await saveTurn(storage, 'saved-a', 'a-1', 2, 'A later question');
    // An answer saved without a request keeps its question only in its result.
    await storage.createSession('saved-b', generation);
    await storage.append({
      id: 'b-0',
      sessionId: 'saved-b',
      createdAt: time(3),
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      question: 'A reply notification question',
      answer: 'reply body',
      sources: [],
      citations: [],
    });
    // The second launch reads the same database again.
    for (let launch = 0; launch < 2; launch++) {
      const store = sessionsFor(storage);
      await store.loadHistory();
      const listed = {
        a: row(store, 'saved-a').title,
        b: row(store, 'saved-b').title,
      };
      expect(listed).toEqual({
        a: long.slice(0, 36),
        b: 'A reply notification question',
      });
      for (const [key, durableId] of [
        ['a', 'saved-a'],
        ['b', 'saved-b'],
      ] as const) {
        const opened = await open(store, durableId);
        expect(opened.restoreFailed).toBeFalsy();
        // The open conversation keeps the title History listed, with its turns.
        expect(opened.title).toBe(listed[key]);
        expect(
          savedHistoryTranscript(
            opened.savedHistoryDisplay ?? [],
            opened.messages,
          ).length,
        ).toBeGreaterThan(0);
      }
      store.dispose();
    }
  });
});

test('a deleted or withdrawn question never stays as a title, listed or open', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const generation = await storage.currentGeneration();
    await storage.createSession('saved-a', generation);
    await saveTurn(storage, 'saved-a', 'a-0', 1, 'Deleted question');
    await saveTurn(storage, 'saved-a', 'a-1', 2, 'Kept question');
    await storage.createSession('saved-b', generation);
    await saveTurn(storage, 'saved-b', 'b-0', 3, 'Withdrawn question');
    await saveTurn(storage, 'saved-b', 'b-1', 4, 'Remaining question');
    const store = sessionsFor(storage);
    await store.loadHistory();
    const opened = await open(store, 'saved-a');
    expect(opened.title).toBe('Deleted question');
    expect(row(store, 'saved-b').title).toBe('Withdrawn question');

    // One write deletes a question; another withdraws the source of one.
    await database.execute(
      "DELETE FROM conversation_artifacts WHERE id = 'a-0'",
    );
    await database.transaction(async tx => {
      await tx.execute(
        "INSERT INTO conversation_request_sources (request_id, source_id) VALUES ('b-0', 'record-1')",
      );
      await tx.execute(
        "INSERT INTO conversation_request_removed_sources (id) VALUES ('record-1')",
      );
    });
    const titles = async () =>
      Object.fromEntries(
        (await storage.listSessions()).items.map(item => [item.id, item.title]),
      );
    // The next listing never selects the removed text.
    expect(await titles()).toEqual({
      'saved-a': { kind: 'question', text: 'Kept question' },
      'saved-b': { kind: 'question', text: 'Remaining question' },
    });

    store.refreshAfterSourceDeletionOwned(['local']);
    await until(
      () =>
        row(store, 'saved-a').title === 'Kept question' &&
        row(store, 'saved-b').title === 'Remaining question',
    );
    const reopened = await open(store, 'saved-a');
    const text = savedHistoryTranscript(
      reopened.savedHistoryDisplay ?? [],
      reopened.messages,
    ).map(item => item.content);
    expect(text).toContain('Kept question');
    expect(text).not.toContain('Deleted question');
    expect(reopened.title).toBe('Kept question');
    store.dispose();
  });
});
