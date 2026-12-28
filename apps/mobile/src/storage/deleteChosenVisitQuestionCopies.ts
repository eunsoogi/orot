import type { SqlExecutor } from '@orot/storage';
import { saveRemovedMaterialQuestion } from './removedMaterialQuestion';
import { questionCopies, type CopyChoice } from './visitQuestionCopies';

/**
 * Re-run the copy match inside the deletion transaction and remove only
 * selected answers whose text, timestamp, and session are unchanged since the
 * notice was prepared. Preserves each deleted answer's authored user message.
 *
 * `choice.skipped` counts:
 *  (a) selected answers whose content changed before deletion ran, plus
 *  (b) later ordinary answers newly added or edited to contain a deleted
 *      question sentence after the notice was prepared.
 * Unchanged answers that the user left unselected are not counted.
 */
export async function deleteChosenCopies(
  tx: SqlExecutor,
  ids: readonly string[],
  choice: CopyChoice,
): Promise<number> {
  const { notice, selected } = choice;
  const current = (await questionCopies(tx, { ids }, true)).answers;
  const seen = new Set(notice.answers.map(answer => answer.id));
  const byId = new Map(current.map(answer => [answer.id, answer]));
  // Compute skipped count locally so a rolled-back transaction never leaks a stale count.
  let skipped = current.filter(answer => !seen.has(answer.id)).length;

  const hasRemovedQuestions =
    (
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE name = 'conversation_removed_material_questions'",
      )
    ).rows.length > 0;

  for (const old of notice.answers) {
    if (!selected.has(old.id)) continue;
    const row = byId.get(old.id);
    if (
      !row ||
      row.text !== old.text ||
      row.date !== old.date ||
      row.session !== old.session
    ) {
      if (
        row ||
        (
          await tx.execute(
            'SELECT 1 FROM conversation_artifacts WHERE id = ?',
            [old.id],
          )
        ).rows.length
      ) {
        skipped++;
      }
      continue;
    }
    if (hasRemovedQuestions) {
      await saveRemovedMaterialQuestion(tx, 'SELECT ?', [old.id]);
    }
    const deleted = await tx.execute(
      'DELETE FROM conversation_artifacts WHERE id = ?',
      [old.id],
    );
    if (deleted.rowsAffected !== 1) {
      throw new Error('Visit answer changed during removal.');
    }
  }
  return skipped;
}
