import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';

/** Derived, session-scoped prompt context. A row never replaces or rewrites the
 * original transcript; dropping it only makes the next request recompute. */
export const PROMPT_CHECKPOINT_TABLE = 'conversation_prompt_checkpoints';

/** Checkpoints of the session that cover the artifact `id`. */
const covering = (session: string, id: string) =>
  `DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=${session} AND EXISTS (
    SELECT 1 FROM json_each(covered_json) c WHERE json_extract(c.value,'$.id')=${id})`;
/** Checkpoints of the artifact's session that cover the artifact `id`. */
const coveringArtifact = (id: string) =>
  `DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id IN (
    SELECT session_id FROM conversation_artifacts WHERE id=${id}) AND EXISTS (
    SELECT 1 FROM json_each(covered_json) c WHERE json_extract(c.value,'$.id')=${id})`;
/** A row placed at or before a cutoff changes the covered ordered prefix. */
const reaching = (session: string, createdAt: string, id: string) =>
  `DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=${session}
    AND (${createdAt} < cutoff_created_at OR (${createdAt} = cutoff_created_at AND ${id} <= cutoff_id))`;

const triggers = [
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_added AFTER INSERT ON conversation_artifacts BEGIN
    ${reaching('NEW.session_id', 'NEW.created_at', 'NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_changed AFTER UPDATE ON conversation_artifacts BEGIN
    ${covering('OLD.session_id', 'OLD.id')};
    ${reaching('NEW.session_id', 'NEW.created_at', 'NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_removed AFTER DELETE ON conversation_artifacts BEGIN
    ${covering('OLD.session_id', 'OLD.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_deleted AFTER INSERT ON conversation_deleted_artifacts BEGIN
    ${coveringArtifact('NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_parent_invalid AFTER INSERT ON conversation_invalid_parents BEGIN
    ${coveringArtifact('NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_source_withdrawn AFTER INSERT ON conversation_artifact_withdrawn_sources BEGIN
    ${coveringArtifact('NEW.artifact_id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_request_added AFTER INSERT ON conversation_requests BEGIN
    ${covering('NEW.session_id', 'NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_request_changed AFTER UPDATE ON conversation_requests BEGIN
    ${covering('OLD.session_id', 'OLD.id')};
    ${covering('NEW.session_id', 'NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_request_removed AFTER DELETE ON conversation_requests BEGIN
    ${covering('OLD.session_id', 'OLD.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_changed AFTER UPDATE ON conversation_artifact_sessions
    WHEN OLD.id IS NOT NEW.id OR OLD.version IS NOT NEW.version OR OLD.generation IS NOT NEW.generation OR OLD.hidden IS NOT NEW.hidden BEGIN
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id IN (OLD.id, NEW.id); END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=OLD.id; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_retired AFTER INSERT ON conversation_artifact_removed_sessions BEGIN
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=NEW.id; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_generation_changed AFTER UPDATE ON conversation_artifact_generation BEGIN
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE}; END`,
];

/** Additive only: creates one derived table and its invalidation triggers.
 * Existing transcript, request, and source rows are never read or changed here. */
export async function setupConversationPromptCheckpoints(tx: SqlExecutor) {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${PROMPT_CHECKPOINT_TABLE} (
      session_id TEXT NOT NULL,
      session_version INTEGER NOT NULL,
      route_key TEXT NOT NULL,
      covered_count INTEGER NOT NULL CHECK (covered_count > 0),
      cutoff_created_at TEXT NOT NULL,
      cutoff_id TEXT NOT NULL,
      covered_json TEXT NOT NULL CHECK (json_valid(covered_json)),
      payload_kind TEXT NOT NULL CHECK (payload_kind IN ('local_summary', 'provider_compaction')),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (session_id, route_key)
    ) WITHOUT ROWID`,
  );
  for (const sql of triggers) await replaceTriggerDefinition(tx, sql);
}
