import type { SqlDatabase } from '@orot/storage';
import {
  conversationTableHashes,
  minute,
  saveTurn,
  type JoinedStorage,
} from '../../../storage/testSupport/joinedConversationFixture';
import {
  answer,
  insertAnswer,
  readAll,
  withOwner,
} from '../testSupport/joinedUnreadableFixture';

const broken: [string, (database: SqlDatabase) => Promise<unknown>][] = [
  ['cut JSON', db => insertAnswer(db, 'bad', minute(5), '{"id":')],
  ['no answer', db => insertAnswer(db, 'bad', minute(5), '{}')],
  [
    'another time in the answer',
    db => insertAnswer(db, 'bad', minute(5), answer('bad', minute(6))),
  ],
  [
    'an id that is too long',
    db => insertAnswer(db, 'b'.repeat(300), minute(5), '{}'),
  ],
  [
    'an unreadable card',
    db =>
      db.execute(
        "INSERT INTO conversation_task_cards VALUES ('owner', 'bad', ?, 1, '{')",
        [minute(5)],
      ),
  ],
  [
    'an interrupted question without text',
    db =>
      db.execute(
        "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('bad', 'owner', 0, '', ?, 'interrupted')",
        [minute(5)],
      ),
  ],
];
test.each(broken)(
  'a stored row with %s gets one line in its place and changes nothing',
  (_name, damage) =>
    withOwner(async (database, storage) => {
      for (let i = 0; i < 12; i++)
        if (i !== 5) await saveTurn(storage, 'owner', `row-${i}`, minute(i));
      await damage(database);
      const before = await conversationTableHashes(database);
      expect(await readAll(storage)).toEqual([
        [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => (i === 5 ? '-' : `row-${i}`)),
        ['row-0', 'row-1'],
      ]);
      expect(await conversationTableHashes(database)).toEqual(before);
    }),
);

test.each([
  ['citations', 'x'],
  ['citations', [null, 1, {}]],
  ['sources', null],
  ['archivedA2UILayout', { component: 1 }],
  ['healthPattern', 1],
  ['healthSummary', { sections: 1 }],
  ['dailyReport', []],
  ['dailyReportSections', 5],
  ['delivery', 1],
  ['initialResponse', 'x'],
  ['visitQuestions', { questions: 1 }],
  ['possibilityConversationOnly', 'x'],
  ['possibilityOriginal', 'x'],
] as const)('a damaged %s field never fails the page', (field, value) =>
  withOwner(async (database, storage) => {
    await saveTurn(storage, 'owner', 'older', minute(1));
    await storage.startRequest({
      id: 'odd',
      sessionId: 'owner',
      sessionVersion: 0,
      question: 'Synthetic question',
      createdAt: minute(2),
    });
    await insertAnswer(
      database,
      'odd',
      minute(2),
      answer('odd', minute(2), { [field]: value }),
    );
    await database.execute(
      "UPDATE conversation_requests SET status = 'completed' WHERE id = 'odd'",
    );
    await database.execute(
      "INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES ('odd', 'owner', 'odd')",
    );
    await saveTurn(storage, 'owner', 'newer', minute(3));
    const [page] = await readAll(storage);
    expect(page).toHaveLength(3);
    expect(['odd', '-']).toContain(page![1]);
    expect([page![0], page![2]]).toEqual(['older', 'newer']);
  }),
);

test('a body whose decoding throws is named alone, and a failing storage fails the page', () =>
  withOwner(async (_database, storage) => {
    for (let i = 0; i < 3; i++)
      await saveTurn(storage, 'owner', `row-${i}`, minute(i));
    let closed = false;
    const failing: JoinedStorage = {
      ...storage,
      async listJoinedTimeline(...args) {
        if (closed) throw new Error('The database is closed.');
        return storage.listJoinedTimeline(...args);
      },
      async readSessionPresentationMany(sessionId, version, ids) {
        if (closed || ids.includes('row-1')) throw new Error('Damaged body.');
        return storage.readSessionPresentationMany(sessionId, version, ids);
      },
    };
    expect(await readAll(failing)).toEqual([['row-0', '-', 'row-2']]);
    const closing: JoinedStorage = {
      ...failing,
      async listJoinedTimeline(...args) {
        const page = await failing.listJoinedTimeline(...args);
        closed = true;
        return page;
      },
    };
    await expect(readAll(closing)).rejects.toThrow('The database is closed.');
  }));

test('neighbouring unreadable rows share one line across conversations and pages', () =>
  withOwner(async (database, storage) => {
    for (let i = 0; i < 40; i++)
      if (i < 5 || i >= 35)
        await saveTurn(storage, 'owner', `row-${i}`, minute(i));
      else if (i === 20) {
        // A row the person deleted does not separate its neighbours.
        await insertAnswer(database, 'deleted', minute(i), '{}');
        await database.execute(
          "INSERT INTO conversation_deleted_artifacts (id) VALUES ('deleted')",
        );
      } else
        await insertAnswer(
          database,
          `bad-${i}`,
          minute(i),
          '{}',
          i % 2 ? 'owner' : 'other',
        );
    expect(await readAll(storage)).toEqual([
      ['-', 'row-35', 'row-36', 'row-37', 'row-38', 'row-39'],
      ['row-0', 'row-1', 'row-2', 'row-3', 'row-4'],
    ]);
  }));

test.each(['broken', '', '2026-01-01', '2026-02-30T00:00:00.000Z', 'Z'])(
  'a row whose stored time is %p is named once, behind the oldest row',
  time =>
    withOwner(async (database, storage) => {
      for (let i = 0; i < 12; i++)
        await saveTurn(storage, 'owner', `row-${i}`, minute(i));
      await insertAnswer(database, 'undated', time, answer('undated', time));
      await insertAnswer(database, 'undated-2', time, '{}', 'other');
      const before = await conversationTableHashes(database);
      expect(await readAll(storage)).toEqual([
        [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => `row-${i}`),
        ['-', 'row-0', 'row-1'],
      ]);
      expect(await conversationTableHashes(database)).toEqual(before);
      // Once the person deletes them, nothing marks their place.
      await database.execute(
        "INSERT INTO conversation_deleted_artifacts (id) VALUES ('undated'), ('undated-2')",
      );
      expect((await readAll(storage))[1]).toEqual(['row-0', 'row-1']);
    }),
);
