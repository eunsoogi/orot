import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { setupConversationOperationJournal } from './conversationOperationJournalSchema';
import { installWithoutSourceEpoch } from './withoutSourceEpoch';

/** Requires the workflow resume table. */
export async function installConversationColdResume(sql: SqlExecutor) {
  await installWithoutSourceEpoch(
    sql,
    'conversation_cold_resumes',
    `request_id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL,
    checkpoint_binding TEXT NOT NULL`,
  );
  for (const [table, key] of [
    ['conversation_workflow_resumes', 'request_id'],
    ['conversation_requests', 'id'],
  ])
    await sql.execute(`CREATE TRIGGER IF NOT EXISTS cold_${table}_removed
    AFTER DELETE ON ${table} BEGIN DELETE FROM conversation_cold_resumes
    WHERE request_id = OLD.${key}; END`);
  await sql.execute(`CREATE TRIGGER IF NOT EXISTS cold_resume_request_finished
    AFTER UPDATE OF status ON conversation_requests
    WHEN NEW.status NOT IN ('active', 'interrupted') BEGIN
    DELETE FROM conversation_cold_resumes WHERE request_id = NEW.id; END`);
}

/** Private reconstruction data lives only in the protected DB. */
export async function setupConversationColdResume(database: SqlDatabase) {
  await setupConversationOperationJournal(database);
  await database.transaction(installConversationColdResume);
}
