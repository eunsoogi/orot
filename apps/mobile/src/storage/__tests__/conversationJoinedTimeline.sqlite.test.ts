import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { joinedTimelineSql } from '../conversationJoinedTimelineQuery';
import {
  conversationTableHashes,
  countStatements,
  joinedPages,
  minute,
  modelB,
  rowName,
  saveTurn,
  seedJoinedConversations,
  signal,
  storedRows,
} from '../testSupport/joinedConversationFixture';

test('paging back reaches every stored row of every conversation once, in time order', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { storage, epochs } = await seedJoinedConversations(database);
    // Model A adopted the newest older conversation; the later two are new.
    expect(epochs[0]).toBe('old-1');
    expect(new Set(epochs).size).toBe(3);
    const expected = await storedRows(database);
    expect(expected).toHaveLength(64);
    for (const limit of [1, 3, 10]) {
      const pages = await joinedPages(storage, limit);
      expect(pages.flatMap(page => page.items.map(rowName))).toEqual(expected);
      expect(
        pages.slice(0, -1).every(page => page.items.length === limit),
      ).toBe(true);
    }
    // Only rows of the current conversation are not marked as earlier, and a
    // start is marked where the next older row is in another conversation, or
    // where the first recorded session of an adopted conversation begins.
    const items = (await joinedPages(storage)).flatMap(page => page.items);
    expect(items.map(item => item.earlier)).toEqual(
      items.map(item => item.sessionId !== epochs[2]),
    );
    expect(items.map(item => item.begins)).toEqual(
      items.map((item, index) => {
        const older = items[index + 1];
        const recorded = (row: typeof item) => !row.id.startsWith('old-');
        if (older?.sessionId === item.sessionId)
          return recorded(item) && !recorded(older) ? 'session' : undefined;
        return older && recorded(item) && item.sessionId !== 'old-2'
          ? 'session'
          : 'conversation';
      }),
    );
  });
});

test('reading, a new setup and a model change keep every stored conversation as it is', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { storage } = await seedJoinedConversations(database);
    const before = await conversationTableHashes(database);
    await joinedPages(createConversationArtifactStorage(database));
    expect(await conversationTableHashes(database)).toEqual(before);
    await storage.continuousSession(modelB, 'epoch-next', minute(200), signal);
    const after = await conversationTableHashes(database);
    // A model change adds one conversation and moves the pointer to it.
    const changed = Object.keys(after).filter(
      name => after[name] !== before[name],
    );
    expect(changed.sort()).toEqual([
      'conversation_active_model',
      'conversation_artifact_sessions',
      'conversation_display_predecessor',
      'conversation_session_list_pending',
      'conversation_session_starts',
    ]);
    await joinedPages(storage);
    expect(await conversationTableHashes(database)).toEqual(after);
    expect((await joinedPages(storage))[0]?.items[0]?.earlier).toBe(true);
  });
});

test('hiding a conversation takes only its rows, and undo returns them', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const { storage, generation } = await seedJoinedConversations(database);
    const read = async () =>
      (await joinedPages(storage)).flatMap(page => page.items.map(rowName));
    const all = await read();
    await storage.hideSession('old-2', 0, generation);
    expect(await read()).toEqual(all.filter(row => !row.endsWith('|old-2')));
    await storage.undoHiddenSession('old-2', 1, generation);
    expect(await read()).toEqual(all);
  });
});

/** Statements the storage part of one page may run, whatever is stored: the
 * lookup of the current conversation, the page, the check for removed parents
 * and, on the last page only, the check for rows without a place. */
const PAGE_STATEMENT_LIMIT = 4;
test.each([100, 1_000])(
  'one page stays under the statement limit with %d stored conversations',
  async conversations => {
    await withMigratedDatabase(async ({ database }) => {
      const seed = createConversationArtifactStorage(database);
      const generation = await seed.currentGeneration();
      await database.transaction(async tx => {
        for (let i = 0; i < conversations; i++) {
          await tx.execute(
            'INSERT INTO conversation_artifact_sessions (id, generation) VALUES (?, ?)',
            [`c-${i}`, generation],
          );
          // Every conversation was used in turns with all others, and the
          // third round has one time for all of them.
          for (let round = 0; round < 3; round++)
            await tx.execute(
              'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
              [
                `r${round}-${i}`,
                `c-${i}`,
                minute(round === 2 ? 9_999 : round * conversations + i),
                '{}',
              ],
            );
        }
      });
      const observed = countStatements(database);
      const storage = createConversationArtifactStorage(observed.database);
      await storage.currentGeneration();
      const expected = await storedRows(database);
      const seen: string[] = [];
      let cursor: Parameters<typeof storage.listJoinedTimeline>[0];
      let most = 0;
      // The newest pages, then pages deep inside the interleaved part.
      for (const start of [0, 1, 2, conversations * 2 - 5]) {
        if (start > 2) {
          const [createdAt, id, , sessionId] = expected[start - 1]!.split('|');
          cursor = {
            createdAt: createdAt!,
            id: id!,
            kind: 'turn',
            sessionId: sessionId!,
          };
        }
        observed.counter.statements = 0;
        const page = await storage.listJoinedTimeline(cursor);
        most = Math.max(most, observed.counter.statements);
        const from = start > 2 ? start : start * 10;
        expect(page.items.map(rowName)).toEqual(
          expected.slice(from, from + 10),
        );
        seen.push(...page.items.map(rowName));
        cursor = page.nextCursor!;
      }
      expect(new Set(seen).size).toBe(40);
      expect(most).toBeLessThanOrEqual(PAGE_STATEMENT_LIMIT);
      // Each source is entered by its existing index, never read in full.
      const plan = await database.execute(
        `EXPLAIN QUERY PLAN ${joinedTimelineSql('NULL')}`,
        [minute(5), 'x', 'turn', 'x', 11],
      );
      expect(
        plan.rows
          .map(row => String(row.detail))
          .filter(detail => /^SCAN (?:x|o|a|k|q)\b/u.test(detail)),
      ).toEqual([]);
    });
  },
);

test('a long run of rows that are never shown does not empty a page', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const generation = await storage.currentGeneration();
    await storage.createSession('owner', generation);
    await saveTurn(storage, 'owner', 'oldest', minute(0));
    for (let i = 1; i <= 60; i++)
      await database.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [`t-${i}`, 'owner', minute(i), '{"treatmentContext":{}}'],
      );
    await saveTurn(storage, 'owner', 'newest', minute(90));
    const pages = await joinedPages(storage);
    expect(pages.map(page => page.items.map(item => item.id))).toEqual([
      ['newest', 'oldest'],
    ]);
  });
});
