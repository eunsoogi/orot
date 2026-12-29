import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import { retainCitingReports } from './conversationSourceWithdrawals';
import { jsonValueChangedPredicate } from './memoryContentChange';

/**
 * Install SQLite lifecycle triggers for Visit Questions meal (`visit_meal_record`)
 * and sent-photo observation (`visit_conversation_photo`) citations.
 * Kept distinct from time-only `meal_record` triggers so menu/slot edits close
 * Visit meal turns without affecting time-only meal comparisons.
 */
export async function setupVisitConversationRecordGuards(tx: SqlExecutor) {
  const citedVisitMeal =
    "s.record_kind = 'visit_meal_record' AND s.record_id = OLD.id";
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_removed_visit_meal_record AFTER DELETE ON meal_entries BEGIN
    ${retainCitingReports(citedVisitMeal)} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_changed_visit_meal_record AFTER UPDATE ON meal_entries
    WHEN OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at
      OR OLD.deleted_at IS NOT NEW.deleted_at OR NEW.deleted_at IS NOT NULL
      OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')} BEGIN
    ${retainCitingReports(citedVisitMeal)} END`,
  );

  const citedVisitPhoto = (replyId: string) =>
    `s.record_kind = 'visit_conversation_photo' AND s.record_id = ${replyId}`;
  const citedVisitPhotoInSession = (sessionId: string) =>
    `s.record_kind = 'visit_conversation_photo' AND s.record_id IN (SELECT p.id FROM conversation_direct_photo_replies p WHERE p.session_id = ${sessionId})`;

  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_removed_visit_photo AFTER DELETE ON conversation_direct_photo_replies BEGIN
    ${retainCitingReports(citedVisitPhoto('OLD.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_changed_visit_photo AFTER UPDATE ON conversation_direct_photo_replies
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id
      OR OLD.submitted_at IS NOT NEW.submitted_at OR OLD.photo_count IS NOT NEW.photo_count BEGIN
    ${retainCitingReports(citedVisitPhoto('OLD.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_deleted_visit_photo_artifact AFTER INSERT ON conversation_deleted_artifacts BEGIN
    ${retainCitingReports(citedVisitPhoto('NEW.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_invalid_visit_photo_parent AFTER INSERT ON conversation_invalid_parents BEGIN
    ${retainCitingReports(citedVisitPhoto('NEW.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_hidden_visit_photo_session AFTER UPDATE OF hidden ON conversation_artifact_sessions
    WHEN NEW.hidden <> 0 BEGIN
    ${retainCitingReports(citedVisitPhotoInSession('NEW.id'))} END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_source_removed_visit_photo_session AFTER INSERT ON conversation_artifact_removed_sessions BEGIN
    ${retainCitingReports(citedVisitPhotoInSession('NEW.id'))} END`,
  );
}
