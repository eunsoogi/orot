import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import {
  conversationRequestIndexNames as indexNames,
  conversationRequestRows,
  installedConversationRequestIndexes as installed,
  queryPlan,
  seedConversationRequestSessions as seed,
  sessionCleanupTriggerStatements,
  sessionReaderStatements,
} from '../testSupport/conversationRequestSessionFixture';

// The timeline walks unanswered requests in time order and stops at its page.
const timelineSearch =
  'SEARCH r USING INDEX conversation_requests_unanswered (session_id=? AND created_at<?)';
const tableScan =
  /^SCAN (conversation_requests|conversation_completions|r|c)$/u;

test('session lookups search conversation requests and completions by index', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database, 3);
    const readers = await sessionReaderStatements(database);
    expect(readers).toHaveLength(4);
    const [timeline, display, , presentation] = readers;
    const timelinePlan = await queryPlan(database, timeline!);
    expect(timelinePlan).toContain(timelineSearch);
    const displayPlan = await queryPlan(database, display!);
    expect(displayPlan).toContain(timelineSearch);
    // A removed-material question checks completions by request or message.
    expect(displayPlan).toContain(
      'SEARCH c USING INDEX conversation_completions_message (message_id=?)',
    );
    const presentationPlan = await queryPlan(database, presentation!);
    expect(presentationPlan).toContain(
      'SEARCH r USING INDEX sqlite_autoindex_conversation_requests_1 (id=?) LEFT-JOIN',
    );
    // Selected ids lead, so the rest of the session is never visited.
    expect(presentationPlan).toContain(
      'SEARCH r USING INDEX sqlite_autoindex_conversation_requests_1 (id=?)',
    );
    expect(presentationPlan).toContain(
      'SEARCH a USING INDEX sqlite_autoindex_conversation_artifacts_1 (id=?)',
    );
    // The cross-session list page aggregates every session, so it visits every
    // eligible request by design; it is compared for identical results below.
    for (const lines of [timelinePlan, displayPlan, presentationPlan])
      expect(lines.filter(line => tableScan.test(line))).toEqual([]);
    const cleanup = await sessionCleanupTriggerStatements(database);
    expect(cleanup).toHaveLength(4);
    // Saves write message_id = request_id, so the message index stays empty.
    expect(
      (
        await database.execute(
          'SELECT count(*) AS n FROM conversation_completions INDEXED BY conversation_completions_message WHERE message_id <> request_id',
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
    for (const statement of cleanup) {
      const lines = await queryPlan(database, statement);
      expect(lines.join('\n')).toMatch(/^(SEARCH |MULTI-INDEX OR)/u);
      expect(lines.filter(line => line.startsWith('SCAN'))).toEqual([]);
    }
  });
});

test('indexed reads and session cleanup return the same rows in the same order as an unindexed table', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database, 3);
    // Completions whose message differs from the request take the partial
    // message index path in answer removal and session removal.
    for (const row of [
      ['session-0-request-5', 'session-0', 'session-2-request-3'],
      ['session-1-request-6', 'session-1', 'session-1-request-3'],
    ])
      await database.execute(
        'INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, ?, ?)',
        row,
      );
    const statements = [
      ...(await sessionReaderStatements(database)),
      {
        sql: 'SELECT * FROM conversation_requests ORDER BY id',
        parameters: [],
      },
    ];
    const observe = async () => {
      const reads = [];
      for (const each of statements)
        reads.push(
          (await database.execute(each.sql, each.parameters as never)).rows,
        );
      let removed: unknown[] = [];
      // Session removal and answer removal run the cleanup triggers, then roll back.
      await database
        .transaction(async tx => {
          await tx.execute(
            'DELETE FROM conversation_artifact_sessions WHERE id = ?',
            ['session-1'],
          );
          await tx.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
            'session-2-request-3',
          ]);
          removed = await conversationRequestRows(tx);
          throw new Error('fixture rollback');
        })
        .catch(error => {
          if (!(error instanceof Error) || error.message !== 'fixture rollback')
            throw error;
        });
      return { reads, removed };
    };
    const indexed = await observe();
    // Every request state is present in the compared rows.
    expect(
      new Set(
        (indexed.reads.at(-1) as { status: string }[]).map(row => row.status),
      ),
    ).toEqual(new Set(['active', 'interrupted', 'cancelled', 'completed']));
    expect(indexed.reads[0]!.length).toBeGreaterThan(0);
    expect(indexed.reads[2]!.length).toBe(3);
    expect(indexed.reads[3]!.length).toBeGreaterThan(0);
    // Both mismatched completions are removed with their answer or session.
    expect(
      (indexed.removed[1] as { request_id: string }[]).some(row =>
        ['session-0-request-5', 'session-1-request-6'].includes(row.request_id),
      ),
    ).toBe(false);
    // Dropping the indexes and restoring the earlier answer-removal trigger
    // restores the previous schema for these tables.
    for (const name of indexNames) await database.execute(`DROP INDEX ${name}`);
    await database.execute(
      'DROP TRIGGER conversation_completion_answer_removed',
    );
    await database.execute(
      'CREATE TRIGGER conversation_completion_answer_removed AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_completions WHERE message_id = OLD.id; DELETE FROM conversation_requests WHERE id = OLD.id AND session_id = OLD.session_id; END',
    );
    expect(await observe()).toEqual(indexed);
  });
});

test('an existing database gains the indexes once, keeps all rows and recovers from an interrupted upgrade', async () => {
  await withMigratedDatabase(async ({ database }) => {
    await seed(database, 2);
    for (const name of indexNames) await database.execute(`DROP INDEX ${name}`);
    const before = await conversationRequestRows(database);
    expect(before[0]!.length).toBe(20);
    // The app stops after creating the indexes but before the setup commits.
    await expect(
      database.transaction(async tx => {
        await setupConversationArtifactSchema(tx);
        expect(await installed(tx)).toHaveLength(indexNames.length);
        throw new Error('stopped during index creation');
      }),
    ).rejects.toThrow('stopped during index creation');
    expect(await installed(database)).toEqual([]);
    expect(await conversationRequestRows(database)).toEqual(before);
    await database.transaction(setupConversationArtifactSchema);
    expect(await installed(database)).toEqual(indexNames.slice().sort());
    const cookie = async () =>
      (await database.execute('PRAGMA schema_version')).rows[0]?.schema_version;
    const installedCookie = await cookie();
    // A repeated setup is a no-op on the schema.
    await database.transaction(setupConversationArtifactSchema);
    expect(await cookie()).toBe(installedCookie);
    expect(await conversationRequestRows(database)).toEqual(before);
    expect((await database.execute('PRAGMA integrity_check')).rows).toEqual([
      { integrity_check: 'ok' },
    ]);
    const storage = createConversationArtifactStorage(database);
    expect((await storage.listTimeline('session-1', 0)).items.length).toBe(4);
  });
});
