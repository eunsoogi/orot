import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import { jsonValueChangedPredicate } from './memoryContentChange';

const deleteMatchingToolEvents = (condition: string) =>
  `DELETE FROM conversation_tool_events WHERE (session_id, run_id, call_id) IN (SELECT session_id, run_id, call_id FROM conversation_tool_dependencies WHERE ${condition});`;

async function tableExists(tx: SqlExecutor, name: string): Promise<boolean> {
  const result = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [name],
  );
  return result.rows.length > 0;
}

/**
 * Install SQLite cleanup triggers for Visit Questions meal (`visit_meal_record`)
 * and sent-photo (`visit_conversation_photo`) tool-event dependencies.
 * Mirrors the artifact record guards so edits, soft/physical deletes, photo
 * invalidations, and session hide/removal retire the owning tool call.
 */
export async function setupVisitConversationToolGuards(tx: SqlExecutor) {
  if (await tableExists(tx, 'meal_entries')) {
    const citedMeal =
      "record_kind = 'visit_meal_record' AND record_id = OLD.id";
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_removed_visit_meal_record AFTER DELETE ON meal_entries BEGIN
      ${deleteMatchingToolEvents(citedMeal)} END`,
    );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_changed_visit_meal_record AFTER UPDATE ON meal_entries
      WHEN OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at
        OR OLD.deleted_at IS NOT NEW.deleted_at OR NEW.deleted_at IS NOT NULL
        OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')} BEGIN
      ${deleteMatchingToolEvents(citedMeal)} END`,
    );
  }

  if (!(await tableExists(tx, 'conversation_direct_photo_replies'))) return;

  const citedPhoto = (replyId: string) =>
    `record_kind = 'visit_conversation_photo' AND record_id = ${replyId}`;
  const citedPhotoInSession = (sessionId: string) =>
    `record_kind = 'visit_conversation_photo' AND record_id IN (SELECT p.id FROM conversation_direct_photo_replies p WHERE p.session_id = ${sessionId})`;

  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER tool_source_removed_visit_photo AFTER DELETE ON conversation_direct_photo_replies BEGIN
    ${deleteMatchingToolEvents(citedPhoto('OLD.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER tool_source_changed_visit_photo AFTER UPDATE ON conversation_direct_photo_replies
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id
      OR OLD.submitted_at IS NOT NEW.submitted_at OR OLD.photo_count IS NOT NEW.photo_count BEGIN
    ${deleteMatchingToolEvents(citedPhoto('OLD.id'))} END`,
  );
  if (await tableExists(tx, 'conversation_deleted_artifacts'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_deleted_visit_photo_artifact AFTER INSERT ON conversation_deleted_artifacts BEGIN
      ${deleteMatchingToolEvents(citedPhoto('NEW.id'))} END`,
    );
  if (await tableExists(tx, 'conversation_invalid_parents'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_invalid_visit_photo_parent AFTER INSERT ON conversation_invalid_parents BEGIN
      ${deleteMatchingToolEvents(citedPhoto('NEW.id'))} END`,
    );
  if (await tableExists(tx, 'conversation_artifact_sessions'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_hidden_visit_photo_session AFTER UPDATE OF hidden ON conversation_artifact_sessions
      WHEN NEW.hidden <> 0 BEGIN
      ${deleteMatchingToolEvents(citedPhotoInSession('NEW.id'))} END`,
    );
  if (await tableExists(tx, 'conversation_artifact_removed_sessions'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER tool_source_removed_visit_photo_session AFTER INSERT ON conversation_artifact_removed_sessions BEGIN
      ${deleteMatchingToolEvents(citedPhotoInSession('NEW.id'))} END`,
    );
}
