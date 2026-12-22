import type { SqlExecutor } from '../src';
import {
  removedRecordReferencePredicate,
  sourceDeletionDependencyPredicate,
} from '../src/sourceDeletionReferences';

/** Install the triggers of the version that deleted a Visit Questions list and
 * its answers with a cited document or recording, as an existing database has
 * them. */
export async function installPreviousVisitDeletionTriggers(sql: SqlExecutor) {
  for (const [kind, table] of [
    ['visit_question', 'visit_questions'],
    ['visit_question_record', 'visit_question_records'],
  ] as const) {
    const dependent = `${table}.id IN (
      WITH target_transcripts AS MATERIALIZED (
        SELECT id, json_extract(payload_json, '$.transcriptId') AS family
        FROM transcript_segments
        WHERE json_extract(payload_json, '$.recordingSourceId') = OLD.id
      )
      SELECT id FROM ${table} WHERE ${sourceDeletionDependencyPredicate(kind, table, 'OLD.id', true)}
    )`;
    const cascade = `source_records_delete_${table}_dependencies`;
    await sql.execute(`DROP TRIGGER ${cascade}`);
    await sql.execute(`CREATE TRIGGER ${cascade} BEFORE DELETE ON source_records BEGIN
      INSERT OR IGNORE INTO source_deletion_tombstones (source_id) SELECT id FROM ${table} WHERE ${dependent};
      DELETE FROM ${table} WHERE ${dependent}; END`);
  }
  const removed = removedRecordReferencePredicate(
    'visit_question_record',
    'NEW.payload_json',
    'NEW.id',
  );
  for (const [name, event] of [
    ['insert', 'INSERT'],
    ['update', 'UPDATE OF id, payload_json'],
  ]) {
    const guard = `visit_question_records_reject_removed_reference_${name}`;
    await sql.execute(`DROP TRIGGER ${guard}`);
    await sql.execute(`CREATE TRIGGER ${guard} BEFORE ${event} ON visit_question_records WHEN ${removed}
      BEGIN SELECT RAISE(ABORT, 'Deleted evidence cannot be reinserted.'); END`);
  }
}
