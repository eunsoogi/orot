import type { SqlDatabase, SqlValue } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { settleConversationSessionList } from '../../../storage/conversationSessionList';
import { createConversationSessionOptions } from '../conversationSessionOptions';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { savedHistoryTranscript } from '../../../ragConversation/conversationSavedHistoryDisplay';
import { getRagConversationCopy } from '../../../ragConversation/copy';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';

jest.setTimeout(120_000);

/** Record every statement, including those inside transactions. */
function recordSql(database: SqlDatabase) {
  const sql: string[] = [];
  const originals = {
    execute: database.execute,
    transaction: database.transaction,
  };
  const execute = database.execute.bind(database);
  const transaction = database.transaction.bind(database);
  Object.assign(database, {
    execute: (query: string, params?: SqlValue[]) => {
      sql.push(query);
      return execute(query, params);
    },
    transaction: (operation: Parameters<SqlDatabase['transaction']>[0]) =>
      transaction(tx =>
        operation({
          commit: tx.commit.bind(tx),
          rollback: tx.rollback.bind(tx),
          execute: (query: string, params?: SqlValue[]) => {
            sql.push(query);
            return tx.execute(query, params);
          },
        }),
      ),
  });
  return { sql, restore: () => Object.assign(database, originals) };
}

const base = Date.parse('2026-10-01T00:00:00.000Z');
const time = (minute: number) => new Date(base + minute * 60_000).toISOString();

async function seed(database: SqlDatabase, sessions: number) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  for (let index = 0; index < sessions; index++) {
    const id = `saved-${String(index).padStart(4, '0')}`;
    await storage.createSession(id, generation);
    await storage.append({
      id: `${id}-turn`,
      sessionId: id,
      createdAt: time(index),
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete',
      question: `private question ${index}`,
      answer: `private answer ${index}`,
      sources: [],
      citations: [],
    });
  }
  return storage;
}

function sessionsFor(
  storage: ReturnType<typeof createConversationArtifactStorage>,
) {
  const data: AiFeatureLocalData = {
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
  };
  return createConversationSessions(
    createConversationSessionOptions({
      loadLocalData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
    }),
  );
}

// A statement that returns saved text or result JSON. An existence probe
// (`SELECT 1 ...`) returns no conversation content.
const contentReads = (sql: readonly string[]) =>
  sql.filter(
    query =>
      /result_json|\bquestion\b|reply_text|task_json|event_json|answer/u.test(
        query,
      ) &&
      /^\s*SELECT/iu.test(query) &&
      !/^\s*SELECT 1 /u.test(query),
  );

test('opening History reads one page of identities and no conversation content, with the same statements at 30, 100 and 300 sessions', async () => {
  const counts: number[] = [];
  for (const total of [30, 100, 300]) {
    await withMigratedDatabase(async ({ database }) => {
      const storage = await seed(database, total);
      // Settle the records the seeding marked pending, as earlier listings would.
      while (await settleConversationSessionList(database));
      const store = sessionsFor(storage);
      const { sql, restore } = recordSql(database);
      try {
        await store.loadHistory();
      } finally {
        restore();
      }
      counts.push(sql.length);
      expect(contentReads(sql)).toEqual([]);
      const listed = store.getSnapshot().sessions.filter(item => item.listed);
      expect(listed).toHaveLength(Math.min(total, 50));
      // Newest first, with each row's last activity time and the title main shows.
      expect(listed[0]!.createdAt).toBe(time(total - 1));
      expect(
        listed.every(
          item =>
            item.title === getRagConversationCopy().newConversation &&
            !item.messages.length &&
            !item.savedHistoryDisplay &&
            !item.restoring,
        ),
      ).toBe(true);
      expect(store.historyHasMore()).toBe(total > 50);
      store.dispose();
    });
  }
  expect(new Set(counts).size).toBe(1);
});

test('later pages arrive on demand and keep earlier rows in place', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 120);
    const store = sessionsFor(storage);
    await store.loadHistory();
    const first = store
      .getSnapshot()
      .sessions.map(item => [item.id, item.createdAt]);
    await store.loadMoreHistory();
    const second = store.getSnapshot().sessions;
    expect(
      second.slice(0, first.length).map(item => [item.id, item.createdAt]),
    ).toEqual(first);
    expect(second.filter(item => item.listed)).toHaveLength(100);
    await store.loadMoreHistory();
    expect(
      store.getSnapshot().sessions.filter(item => item.listed),
    ).toHaveLength(120);
    expect(store.historyHasMore()).toBe(false);
    // Reopening History refreshes the newest page without duplicating rows.
    await store.loadHistory();
    expect(
      store.getSnapshot().sessions.filter(item => item.listed),
    ).toHaveLength(120);
    store.dispose();
  });
});

test('selecting a listed conversation restores only that one through the saved display path', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 5);
    const store = sessionsFor(storage);
    await store.loadHistory();
    const target = store
      .getSnapshot()
      .sessions.find(item => item.listed?.id === 'saved-0002')!;
    const { sql, restore } = recordSql(database);
    store.select(target.id);
    expect(
      store.getSnapshot().sessions.find(item => item.id === target.id)
        ?.restoring,
    ).toBe(true);
    for (
      let attempt = 0;
      attempt < 50 &&
      store.getSnapshot().sessions.find(item => item.id === target.id)
        ?.restoring;
      attempt++
    )
      await new Promise(resolve => setTimeout(resolve, 10));
    restore();
    const opened = store
      .getSnapshot()
      .sessions.find(item => item.id === target.id)!;
    expect(opened.listed).toBeUndefined();
    expect(opened.restoreFailed).toBeFalsy();
    expect(
      savedHistoryTranscript(
        opened.savedHistoryDisplay ?? [],
        opened.messages,
      ).map(item => item.content),
    ).toContain('private question 2');
    // Other rows stay unread.
    expect(
      store.getSnapshot().sessions.filter(item => item.listed),
    ).toHaveLength(4);
    expect(sql.join('\n')).not.toMatch(/saved-0001|saved-0003/u);
    expect(store.toolSourceSessionId(target.id)).toBe('saved-0002');
    store.dispose();
  });
});

test('a failure opening one listed conversation leaves the list and the others intact', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 3);
    const store = sessionsFor(storage);
    await store.loadHistory();
    const rows = () => store.getSnapshot().sessions.map(item => item.id);
    const before = rows();
    const target = store
      .getSnapshot()
      .sessions.find(item => item.listed?.id === 'saved-0001')!;
    // The conversation changes after it was listed; the open-time version check rejects it.
    await database.execute(
      "UPDATE conversation_artifact_sessions SET version = version + 1 WHERE id = 'saved-0001'",
    );
    store.select(target.id);
    for (
      let attempt = 0;
      attempt < 50 &&
      store.getSnapshot().sessions.find(item => item.id === target.id)
        ?.restoring;
      attempt++
    )
      await new Promise(resolve => setTimeout(resolve, 10));
    expect(
      store.getSnapshot().sessions.find(item => item.id === target.id)
        ?.restoreFailed,
    ).toBe(true);
    expect(rows()).toEqual(before);
    expect(
      store
        .getSnapshot()
        .sessions.filter(item => item.listed)
        .map(item => item.listed!.id)
        .sort(),
    ).toEqual(['saved-0000', 'saved-0002']);
    store.dispose();
  });
});

test('deleting an unopened row hides its saved conversation, and Undo lists it again without reading it', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 3);
    const store = sessionsFor(storage);
    await store.loadHistory();
    const target = store
      .getSnapshot()
      .sessions.find(item => item.listed?.id === 'saved-0000')!;
    await store.remove(target.id);
    expect(
      store.getSnapshot().sessions.some(item => item.id === target.id),
    ).toBe(false);
    expect(
      (await storage.listSessions()).items.map(item => item.id),
    ).not.toContain('saved-0000');
    store.undoRemove();
    for (
      let attempt = 0;
      attempt < 50 &&
      !(await storage.listSessions()).items.some(
        item => item.id === 'saved-0000',
      );
      attempt++
    )
      await new Promise(resolve => setTimeout(resolve, 10));
    expect((await storage.listSessions()).items.map(item => item.id)).toContain(
      'saved-0000',
    );
    store.dispose();
  });
});

test('listed rows match the eager main path in order, time, day and title', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = await seed(database, 12);
    const lazy = sessionsFor(storage);
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    };
    const options = createConversationSessionOptions({
      loadLocalData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
    });
    // Without listed rows, History attaches and restores every conversation as on main.
    const eagerRetention = { ...options.retention! };
    delete (eagerRetention as { attachListed?: unknown }).attachListed;
    const eager = createConversationSessions({
      ...options,
      retention: eagerRetention,
    });
    await lazy.loadHistory();
    await eager.loadHistory();
    const rows = (store: typeof lazy) =>
      [...store.getSnapshot().sessions]
        .filter(session => session.id !== store.getSnapshot().activeId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
        .map(session => [
          session.title,
          session.createdAt,
          store.toolSourceSessionId(session.id) ?? session.listed?.id,
        ]);
    expect(
      eager.getSnapshot().sessions.filter(item => item.savedHistoryDisplay),
    ).toHaveLength(12);
    expect(rows(lazy)).toEqual(rows(eager));
    lazy.dispose();
    eager.dispose();
  });
});
