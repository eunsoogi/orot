import { deleteChosenCopies } from './deleteChosenVisitQuestionCopies';
import type { CopyChoice } from './visitQuestionCopies';
import { saveRemovedMaterialQuestion } from './removedMaterialQuestion';
import type { SqlExecutor } from '@orot/storage';
import { preserveAuthoredVisitAnswers } from './preserveAuthoredVisitAnswers';
import { followReducedAnswers } from './savedVisitQuestionRevisions';
import { refreshConversationVisitResultDigests } from './conversationVisitDigest';
import {
  DELETED_VISIT_QUESTIONS,
  ensureVisitQuestionDeletions,
} from './visitQuestionsTakenOut';

/** Delete the revalidated selection and its copies without losing authored answers. */
export async function deletePreparedVisitQuestions(
  tx: SqlExecutor | undefined,
  appointmentId: string,
  questionIds: readonly string[],
  choice?: CopyChoice,
): Promise<boolean> {
  if (!questionIds.length) return false;
  if (!tx) throw new Error('Atomic prepared question deletion is unavailable.');
  return preserveAuthoredVisitAnswers(tx, async () => {
    const skipped = choice
      ? await deleteChosenCopies(tx, questionIds, choice)
      : 0;
    const deleted = await deleteSelection(tx, appointmentId, questionIds);
    // Record skipped count only after question deletion succeeds.
    if (choice && deleted) choice.skipped = skipped;
    return deleted;
  });
}

/** Keep only opaque IDs. An older open review cannot save these candidates
 * again after the deletion commits, even when it still holds the draft. */
export async function setupDeletedGeneratedVisitQuestions(tx: SqlExecutor) {
  await ensureVisitQuestionDeletions(tx);
  for (const event of ['INSERT', 'UPDATE OF id'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS deleted_generated_visit_question_${event === 'INSERT' ? 'insert' : 'update'}
      BEFORE ${event} ON visit_questions
      WHEN EXISTS (SELECT 1 FROM ${DELETED_VISIT_QUESTIONS} WHERE id=NEW.id)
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
  await tx.execute(`INSERT INTO ${DELETED_VISIT_QUESTIONS}(id) ${selected}`, [
    ids,
  ]);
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
    const whole = `SELECT id FROM conversation_artifacts WHERE ${draft}
        AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})
        AND NOT EXISTS (SELECT 1 FROM ${candidates} c WHERE NOT ${matches})`;
    const args = [appointmentId, ids, ids];
    // Preserve only committed authored requests before the completion trigger runs.
    if (
      (
        await tx.execute(
          "SELECT 1 FROM sqlite_master WHERE name='conversation_removed_material_questions'",
        )
      ).rows.length
    )
      await saveRemovedMaterialQuestion(tx, whole, args);
    await tx.execute(
      `DELETE FROM conversation_artifacts WHERE id IN (${whole})`,
      args,
    );
    // A single draft can include unsaved candidates. Erase only the archived
    // copies we own, and the short opening that a model wrote before them: it
    // can repeat one of them. The answer stays with the other questions (see
    // visitQuestionsTakenOut).
    const affected = `${draft}
          AND EXISTS (SELECT 1 FROM ${candidates} c WHERE ${matches})`;
    // The request of the answer keeps a copy of that opening.
    await tx.execute(
      `UPDATE conversation_requests SET reviewed_opening_json = NULL
        WHERE reviewed_opening_json IS NOT NULL
          AND id IN (SELECT id FROM conversation_artifacts WHERE ${affected})`,
      [appointmentId, ids],
    );
    await followReducedAnswers(tx, affected, [appointmentId, ids], () =>
      tx.execute(
        `UPDATE conversation_artifacts
        SET result_json=json_remove(json_set(result_json,'$.visitQuestions.candidates',
          json((SELECT json_group_array(json(c.value))
            FROM ${candidates} c WHERE NOT ${matches}))),'$.initialResponse')
        WHERE ${affected}`,
        [ids, appointmentId, ids],
      ),
    );
    await refreshConversationVisitResultDigests(tx, appointmentId);
  }
  return true;
}
