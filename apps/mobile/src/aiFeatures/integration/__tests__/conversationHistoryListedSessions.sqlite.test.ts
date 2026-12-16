import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { settleConversationSessionList } from '../../../storage/conversationSessionList';
import { savedHistoryTranscript } from '../../../ragConversation/conversationSavedHistoryDisplay';
import { getRagConversationCopy } from '../../../ragConversation/copy';
import {
  contentReads,
  recordSql,
  seed,
  sessionsFor,
  time,
} from '../testSupport/listedHistoryFixture';

jest.setTimeout(120_000);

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
