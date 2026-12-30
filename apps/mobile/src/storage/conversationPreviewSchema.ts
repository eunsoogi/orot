import {
  replaceTriggerDefinitions,
  retireTriggerDefinitions,
} from './triggerDefinition';
import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';

/** Earlier builds removed every preview when one of these tables changed. */
const legacyPreviewTriggers = [
  ...new Set([
    ...Object.values(STORAGE_TABLES).map(value => value.table),
    'manual_history_entries',
    'agent_memory_records',
    'symptom_summary_runs',
    'transcript_artifact_staleness',
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
    'legacy_symptom_deleted',
    'conversation_artifacts',
    'conversation_tool_events',
    'conversation_task_cards',
    'conversation_invalid_parents',
    'conversation_request_sources',
    'conversation_request_removed_sources',
    'research_artifacts',
  ]),
].flatMap(table =>
  ['insert', 'update', 'delete'].map(
    event => `conversation_preview_${table}_${event}`,
  ),
);
const previewTable =
  'CREATE TABLE conversation_request_previews (request_id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, session_version INTEGER NOT NULL, boundary INTEGER NOT NULL, template_json TEXT NOT NULL, body TEXT NOT NULL)';
const lifecycleTriggers = {
  conversation_preview_answer_saved:
    'CREATE TRIGGER conversation_preview_answer_saved AFTER INSERT ON conversation_artifacts BEGIN DELETE FROM conversation_request_previews WHERE request_id = NEW.id AND session_id = NEW.session_id; END',
  conversation_preview_answer_updated:
    'CREATE TRIGGER conversation_preview_answer_updated AFTER UPDATE ON conversation_artifacts BEGIN DELETE FROM conversation_request_previews WHERE request_id = NEW.id AND session_id = NEW.session_id; END',
  conversation_preview_request_removed:
    'CREATE TRIGGER conversation_preview_request_removed AFTER DELETE ON conversation_requests BEGIN DELETE FROM conversation_request_previews WHERE request_id = OLD.id; END',
  conversation_preview_request_changed:
    "CREATE TRIGGER conversation_preview_request_changed AFTER UPDATE ON conversation_requests WHEN NEW.status IN ('cancelled', 'completed') OR OLD.session_version IS NOT NEW.session_version OR OLD.input_json IS NOT NEW.input_json BEGIN DELETE FROM conversation_request_previews WHERE request_id = OLD.id; END",
};

/** A preview ends with its request; request epochs reject late writers. */
export async function setupConversationPreviewSchema(tx: SqlExecutor) {
  await retireTriggerDefinitions(tx, legacyPreviewTriggers);
  const installed = await tx.execute(
    "SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = 'conversation_request_previews'",
  );
  if (installed.rows[0]?.sql !== previewTable) {
    // An older table holds only drafts of interrupted requests.
    await tx.execute('DROP TABLE IF EXISTS conversation_request_previews');
    await tx.execute(previewTable);
  }
  const columns = await tx.execute('PRAGMA table_info(conversation_requests)');
  if (!columns.rows.some(row => row.name === 'preview_boundary'))
    await tx.execute(
      'ALTER TABLE conversation_requests ADD COLUMN preview_boundary INTEGER NOT NULL DEFAULT 0',
    );
  // A validated answer supersedes only its own raw preview, including partial answers.
  await replaceTriggerDefinitions(tx, Object.values(lifecycleTriggers));
}
