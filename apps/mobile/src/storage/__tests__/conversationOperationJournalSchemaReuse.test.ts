import { recording, triggerNames } from '../testSupport/schemaReuseTrace';

import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { setupConversationOperationJournal } from '../conversationOperationJournalSchema';

const catalogProbes = (statements: string[]) =>
  statements.filter(
    sql => sql.includes('sqlite_master') || sql.startsWith('PRAGMA table_info'),
  ).length;

test('an unchanged schema reuses the committed setup without a catalog probe or transaction', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const db = recording(f.connection.database);
    await setupConversationOperationJournal(db.facade);
    expect(catalogProbes(db.take().statements)).toBeGreaterThan(0);
    const guards = await triggerNames(f.connection.database);

    await setupConversationOperationJournal(db.facade);
    const reused = db.take();
    expect(reused.transactions).toBe(0);
    expect(catalogProbes(reused.statements)).toBe(0);
    expect(reused.statements).toEqual([
      'PRAGMA schema_version',
      'SELECT id FROM conversation_journal_epoch WHERE id = 1',
    ]);
    expect(await triggerNames(f.connection.database)).toEqual(guards);
  } finally {
    f.connection.close();
  }
});

test('a deleted epoch singleton is repaired even though the cookie did not move', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const db = recording(f.connection.database);
    await setupConversationOperationJournal(db.facade);
    await f.connection.database.execute(
      'UPDATE conversation_journal_epoch SET value = 7 WHERE id = 1',
    );
    await setupConversationOperationJournal(db.facade);
    // An existing epoch is never overwritten by a reused setup.
    expect(
      (
        await f.connection.database.execute(
          'SELECT value FROM conversation_journal_epoch',
        )
      ).rows,
    ).toEqual([{ value: 7 }]);

    await f.connection.database.execute(
      'DELETE FROM conversation_journal_epoch',
    );
    db.take();
    await setupConversationOperationJournal(db.facade);
    expect(db.take().transactions).toBe(1);
    expect(
      (
        await f.connection.database.execute(
          'SELECT id, value FROM conversation_journal_epoch',
        )
      ).rows,
    ).toEqual([{ id: 1, value: 0 }]);
  } finally {
    f.connection.close();
  }
});

test('a lazily opened source table or a dropped guard reruns the full setup', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const db = recording(f.connection.database);
    await setupConversationOperationJournal(db.facade);
    await f.connection.database.execute(
      'CREATE TABLE IF NOT EXISTS research_artifacts (id INTEGER PRIMARY KEY, snapshot_json TEXT, search_text TEXT)',
    );
    await setupConversationOperationJournal(db.facade);
    const guards = await triggerNames(f.connection.database);
    expect(guards).toEqual(
      expect.arrayContaining([
        'journal_source_research_artifacts_UPDATE',
        'journal_source_research_artifacts_DELETE',
      ]),
    );

    await f.connection.database.execute(
      'DROP TRIGGER journal_source_research_artifacts_DELETE',
    );
    await setupConversationOperationJournal(db.facade);
    expect(await triggerNames(f.connection.database)).toEqual(guards);
  } finally {
    f.connection.close();
  }
});
