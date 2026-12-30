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
    expect(reused.statements).toEqual(['PRAGMA schema_version']);
    expect(await triggerNames(f.connection.database)).toEqual(guards);
  } finally {
    f.connection.close();
  }
});

test('a dropped guard reruns the full setup', async () => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const db = recording(f.connection.database);
    await setupConversationOperationJournal(db.facade);
    const guards = await triggerNames(f.connection.database);
    expect(guards).toContain('journal_conversation_requests_removed');

    await f.connection.database.execute(
      'DROP TRIGGER journal_conversation_requests_removed',
    );
    await setupConversationOperationJournal(db.facade);
    expect(await triggerNames(f.connection.database)).toEqual(guards);
  } finally {
    f.connection.close();
  }
});
