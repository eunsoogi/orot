import { SAVED_REPORT_SOURCE_EDITS } from './savedReportSourceEdits';
import type { SqlExecutor } from '@orot/storage';
import { voiceCallMarkerSql } from './voiceCallPromptTurns';
import { replaceTriggerDefinition } from './triggerDefinition';

/** Derived, session-scoped prompt context. A row never replaces or rewrites the
 * original transcript; dropping it only makes the next request recompute. */
export const PROMPT_CHECKPOINT_TABLE = 'conversation_prompt_checkpoints';
export const PROMPT_ROUTE_TABLE = 'conversation_prompt_routes';

/** Checkpoints of the session that cover the artifact `id`. */
const covering = (session: string, id: string) =>
  `DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=${session} AND EXISTS (
    SELECT 1 FROM json_each(covered_json) c WHERE json_extract(c.value,'$.id')=${id})`;
/** Checkpoints of the artifact's session that cover the artifact `id`. */
const coveringArtifact = (id: string) =>
  `DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id IN (
    SELECT session_id FROM conversation_artifacts WHERE id=${id}) AND EXISTS (
    SELECT 1 FROM json_each(covered_json) c WHERE json_extract(c.value,'$.id')=${id})`;
/**
 * Triggers clean up only real changes to covered turns or their eligibility.
 * A same-value rewrite keeps the checkpoint. An insertion or move into the
 * covered range needs no trigger: every read and publication compares the
 * exact ordered eligible prefix, so an eligible newcomer makes the checkpoint
 * stale and an ineligible one (for example a partial answer) changes nothing.
 */
const triggers = [
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_changed AFTER UPDATE ON conversation_artifacts
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json BEGIN
    ${covering('OLD.session_id', 'OLD.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_removed AFTER DELETE ON conversation_artifacts BEGIN
    ${covering('OLD.session_id', 'OLD.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_turn_deleted AFTER INSERT ON conversation_deleted_artifacts BEGIN
    ${coveringArtifact('NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_parent_invalid AFTER INSERT ON conversation_invalid_parents BEGIN
    ${coveringArtifact('NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_source_withdrawn AFTER INSERT ON conversation_artifact_withdrawn_sources BEGIN
    ${coveringArtifact('NEW.artifact_id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_report_edited AFTER INSERT ON ${SAVED_REPORT_SOURCE_EDITS} WHEN NEW.report_kind = 'generated_conversation' BEGIN
    ${coveringArtifact('NEW.report_id')}; END`,
  // A covered turn's request row can only make it ineligible by being
  // unfinished or by carrying submitted input; deleting it cannot.
  `CREATE TRIGGER conversation_prompt_checkpoint_request_added AFTER INSERT ON conversation_requests
    WHEN NEW.status <> 'completed' OR NEW.input_json IS NOT NULL BEGIN
    ${covering('NEW.session_id', 'NEW.id')}; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_request_changed AFTER UPDATE ON conversation_requests
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.status IS NOT NEW.status OR OLD.input_json IS NOT NEW.input_json BEGIN
    ${covering('OLD.session_id', 'OLD.id')};
    ${covering('NEW.session_id', 'NEW.id')}; END`,
  // A removed call leaves no summary of it, and permanently invalidates the
  // later answers that were given its text, exactly like a removed typed turn.
  `CREATE TRIGGER conversation_prompt_checkpoint_call_removed AFTER DELETE ON conversation_voice_observed_captions BEGIN
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=OLD.session_id AND EXISTS (
      SELECT 1 FROM json_each(covered_json) c WHERE ${voiceCallMarkerSql("json_extract(c.value,'$.id')")}=OLD.marker_id);
    INSERT INTO conversation_invalid_parents (id)
      SELECT DISTINCT s.record_id FROM conversation_artifact_sources s
      JOIN conversation_artifacts a ON a.id=s.artifact_id AND a.session_id=OLD.session_id
      WHERE s.record_kind='generated_conversation' AND ${voiceCallMarkerSql('s.record_id')}=OLD.marker_id
      AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id=s.record_id); END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_changed AFTER UPDATE ON conversation_artifact_sessions
    WHEN OLD.id IS NOT NEW.id OR OLD.version IS NOT NEW.version OR OLD.generation IS NOT NEW.generation OR OLD.hidden IS NOT NEW.hidden BEGIN
    DELETE FROM ${PROMPT_ROUTE_TABLE} WHERE session_id IN (OLD.id, NEW.id);
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id IN (OLD.id, NEW.id); END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN
    DELETE FROM ${PROMPT_ROUTE_TABLE} WHERE session_id=OLD.id;
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=OLD.id; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_session_retired AFTER INSERT ON conversation_artifact_removed_sessions BEGIN
    DELETE FROM ${PROMPT_ROUTE_TABLE} WHERE session_id=NEW.id;
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id=NEW.id; END`,
  `CREATE TRIGGER conversation_prompt_checkpoint_generation_changed AFTER UPDATE ON conversation_artifact_generation
    WHEN OLD.generation IS NOT NEW.generation BEGIN
    DELETE FROM ${PROMPT_ROUTE_TABLE};
    DELETE FROM ${PROMPT_CHECKPOINT_TABLE}; END`,
];

/** Additive only: creates derived tables and their invalidation triggers.
 * Existing transcript, request, and source rows are never read or changed here. */
export async function setupConversationPromptCheckpoints(tx: SqlExecutor) {
  // A selection exists even when the full session fits and no summary is
  // saved. Recreating it after a discard must never reuse an earlier token.
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${PROMPT_ROUTE_TABLE} (
      session_id TEXT PRIMARY KEY NOT NULL,
      session_version INTEGER NOT NULL,
      route_key TEXT NOT NULL,
      generation TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
    ) WITHOUT ROWID`,
  );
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
