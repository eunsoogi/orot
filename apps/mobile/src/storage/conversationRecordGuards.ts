import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { jsonValueChangedPredicate } from './memoryContentChange';

/** Preserve committed display receipts on an in-place correction only. */
export async function setupConversationRecordGuards(tx: SqlExecutor) {
  for (const [kind, { table }] of Object.entries(STORAGE_TABLES)) {
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS conversation_source_removed_${kind} AFTER DELETE ON ${table} BEGIN
      DELETE FROM conversation_artifacts WHERE id IN (SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = '${kind}' AND record_id = OLD.id); END`);
    await tx.execute(
      `DROP TRIGGER IF EXISTS conversation_source_changed_${kind}`,
    );
    // A same-ID correction can leave a committed display receipt in the archive.
    // Deletion, ID changes and strict evidence consumers keep their existing fences.
    const preserveDisplay =
      kind === 'health_observation' || kind === 'appointment'
        ? `AND (OLD.id IS NOT NEW.id OR NOT EXISTS (
          SELECT 1 FROM conversation_artifacts a JOIN conversation_completions c
            ON c.message_id = a.id AND c.request_id = a.id AND c.session_id = a.session_id
          WHERE a.id = artifact_id AND CASE WHEN json_valid(a.result_json) THEN
            json_type(a.result_json, '$.possibilityOriginal') = 'object' OR
            json_type(a.result_json, '$.visitQuestions') = 'object' ELSE 0 END))`
        : '';
    await tx.execute(`CREATE TRIGGER conversation_source_changed_${kind} AFTER UPDATE ON ${table}
      WHEN OLD.id IS NOT NEW.id OR ${jsonValueChangedPredicate('OLD.payload_json', 'NEW.payload_json')} BEGIN
      DELETE FROM conversation_artifacts WHERE id IN (SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = '${kind}' AND record_id = OLD.id ${preserveDisplay}); END`);
  }
}
