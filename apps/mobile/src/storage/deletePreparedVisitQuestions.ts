import type { SqlExecutor } from '@orot/storage';
import { preserveAuthoredVisitAnswers } from './preserveAuthoredVisitAnswers';

/** Delete the revalidated selection and its copies without losing authored answers. */
export async function deletePreparedVisitQuestions(
  tx: SqlExecutor | undefined,
  appointmentId: string,
  questionIds: readonly string[],
): Promise<boolean> {
  if (!questionIds.length) return false;
  if (!tx) throw new Error('Atomic prepared question deletion is unavailable.');
  return preserveAuthoredVisitAnswers(tx, () =>
    deleteSelection(tx, appointmentId, questionIds),
  );
}

/** Keep only opaque IDs. An older open review cannot save these candidates
 * again after the deletion commits, even when it still holds the draft. */
export async function setupDeletedGeneratedVisitQuestions(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS deleted_generated_visit_questions (
    id TEXT PRIMARY KEY NOT NULL
  )`);
  for (const event of ['INSERT', 'UPDATE OF id'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS deleted_generated_visit_question_${event === 'INSERT' ? 'insert' : 'update'}
      BEFORE ${event} ON visit_questions
      WHEN EXISTS (SELECT 1 FROM deleted_generated_visit_questions WHERE id=NEW.id)
      BEGIN SELECT RAISE(ABORT, 'Deleted generated question cannot be restored.'); END`);
}

async function deleteSelection(
  tx: SqlExecutor,
  appointmentId: string,
  questionIds: readonly string[],
) {
  const ids = JSON.stringify(questionIds);
  const selected = 'SELECT value FROM json_each(?)';
  await setupDeletedGeneratedVisitQuestions(tx);
  await tx.execute(
    `INSERT INTO deleted_generated_visit_questions(id) ${selected}`,
    [ids],
  );
  const result = await tx.execute(
    `DELETE FROM visit_questions WHERE id IN (${selected})
      AND CASE WHEN json_valid(payload_json)
        THEN json_extract(payload_json,'$.appointmentId') END=?`,
    [ids, appointmentId],
  );
  if (result.rowsAffected !== questionIds.length)
    throw new Error('The prepared question group changed during deletion.');
  const archive = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_artifacts'",
  );
  if (archive.rows.length) {
    const draft = `CASE WHEN json_valid(result_json)
      THEN json_extract(result_json,'$.visitQuestions.appointmentId') END = ?`;
    const candidates = "json_each(result_json,'$.visitQuestions.candidates')";
    const matches = `EXISTS (
      SELECT 1 FROM json_each(?) q
      WHERE q.value=json_extract(c.value,'$.identity.id')
    )`;
    await tx.execute(
      `DELETE FROM conversation_artifacts WHERE ${draft}
        AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})
        AND NOT EXISTS (SELECT 1 FROM ${candidates} c WHERE NOT ${matches})`,
      [appointmentId, ids, ids],
    );
    // A single draft can include unsaved candidates. Erase only the archived
    // copies we own and let the existing mutation fence retire the old render.
    await tx.execute(
      `UPDATE conversation_artifacts
        SET result_json=json_set(result_json,'$.visitQuestions.candidates',
          json((SELECT json_group_array(json(c.value))
            FROM ${candidates} c WHERE NOT ${matches})))
        WHERE ${draft}
          AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})`,
      [ids, appointmentId, ids],
    );
  }
  return true;
}
