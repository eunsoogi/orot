import { setupRemovedMaterialQuestion } from './removedMaterialQuestion';
import { replaceTriggerDefinition } from './triggerDefinition';
import type { SqlExecutor } from '@orot/storage';
import { setupConversationRequestSources } from './conversationRequestSources';

/** A request that can show its question without an answer row: interrupted, or
 * completed by a local outcome. The partial index below needs these exact
 * terms in a query's WHERE clause. */
export const unansweredConversationRequest = (alias = '') =>
  `(${alias}status = 'interrupted' OR (${alias}status = 'completed' AND ${alias}local_outcome_json IS NOT NULL))`;

/** Session-scoped lookups. Each index runs in the caller's setup transaction,
 * so an interrupted upgrade leaves no partial index and setup can repeat.
 * Keep the set narrow: every index is maintained on each request save. */
export const conversationRequestIndexDefinitions = [
  // Timeline and list reads and session-removal cleanup. A session holds few
  // versions, so the version filter needs no extra key column on every save.
  'CREATE INDEX IF NOT EXISTS conversation_requests_session ON conversation_requests (session_id)',
  // Session-removal cleanup.
  'CREATE INDEX IF NOT EXISTS conversation_completions_session ON conversation_completions (session_id)',
  // Saves write message_id = request_id, which the primary key already finds;
  // only completions whose message differs need this index, so saves skip it.
  'CREATE INDEX IF NOT EXISTS conversation_completions_message ON conversation_completions (message_id) WHERE message_id <> request_id',
  // History titles look for unanswered questions, oldest first. Ordinary
  // answered requests never enter this index, so their saves skip it.
  `CREATE INDEX IF NOT EXISTS conversation_requests_unanswered ON conversation_requests (session_id, created_at, id) WHERE ${unansweredConversationRequest()}`,
] as const;

async function setupConversationRequestIndexes(tx: SqlExecutor) {
  for (const sql of conversationRequestIndexDefinitions) await tx.execute(sql);
}

/** Request checkpoints and completion rows share the protected answer database. */
export async function setupConversationRequests(tx: SqlExecutor) {
  await tx.execute(
    "CREATE TABLE IF NOT EXISTS conversation_requests (id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, session_version INTEGER NOT NULL, question TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'interrupted', 'cancelled', 'completed'))) ",
  );
  const columns = await tx.execute('PRAGMA table_info(conversation_requests)');
  if (!columns.rows.some(row => row.name === 'input_json'))
    await tx.execute(
      'ALTER TABLE conversation_requests ADD COLUMN input_json TEXT',
    );
  if (!columns.rows.some(row => row.name === 'interruption_reason'))
    await tx.execute(
      'ALTER TABLE conversation_requests ADD COLUMN interruption_reason TEXT',
    );
  if (!columns.rows.some(row => row.name === 'local_outcome_json'))
    await tx.execute(
      'ALTER TABLE conversation_requests ADD COLUMN local_outcome_json TEXT',
    );
  if (!columns.rows.some(row => row.name === 'reviewed_opening_json'))
    await tx.execute(
      'ALTER TABLE conversation_requests ADD COLUMN reviewed_opening_json TEXT',
    );
  await setupConversationRequestSources(tx);
  await setupRemovedMaterialQuestion(tx);
  // Opaque identity fences outlive session deletion so late work cannot claim a new conversation.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_request_identities (id TEXT PRIMARY KEY NOT NULL)',
  );
  await tx.execute(
    'INSERT OR IGNORE INTO conversation_request_identities (id) SELECT id FROM conversation_requests',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_completions (request_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, message_id TEXT NOT NULL)',
  );
  await setupConversationRequestIndexes(tx);
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_requests_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_requests WHERE session_id = OLD.id; DELETE FROM conversation_completions WHERE session_id = OLD.id; END',
  );
  await replaceTriggerDefinition(
    tx,
    'CREATE TRIGGER conversation_completion_answer_removed AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_completions WHERE (request_id = OLD.id AND message_id = OLD.id) OR (message_id = OLD.id AND message_id <> request_id); DELETE FROM conversation_requests WHERE id = OLD.id AND session_id = OLD.session_id; END',
  );
}
