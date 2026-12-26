import type { SqlExecutor, SqlValue } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { replaceTriggerDefinition } from './triggerDefinition';
import {
  ensureVisitQuestionDeletions,
  visitQuestionsTakenOut,
} from './visitQuestionsTakenOut';

/** A rewritten answer loses its bookmark. The deletion of some questions moves
 * the bookmark to the remaining ones itself, below. */
export async function setupRewrittenVisitBookmarks(tx: SqlExecutor) {
  await ensureVisitQuestionDeletions(tx);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER saved_visit_question_changed
    AFTER UPDATE OF result_json ON conversation_artifacts
    WHEN NEW.result_json IS NOT OLD.result_json AND NOT ${visitQuestionsTakenOut} BEGIN
      DELETE FROM saved_visit_question_refs WHERE artifact_id = OLD.id;
    END`,
  );
}

/** What a bookmark of Visit Questions pins: the exact saved answer. */
const revisionOf = (raw: unknown) => {
  const answer = decodeConversationArtifact(raw);
  return answer ? fingerprint(answer) : undefined;
};

/** Run the deletion of some questions of the answers in `where`, and let each
 * bookmark that still matched its answer follow it to the remaining questions.
 * A bookmark that did not match stays closed. */
export async function followReducedAnswers(
  tx: SqlExecutor,
  where: string,
  bindings: SqlValue[],
  reduce: () => Promise<unknown>,
) {
  const { rows: tables } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'saved_visit_question_refs'",
  );
  const { rows: bookmarks } = tables.length
    ? await tx.execute(
        `SELECT a.id, a.result_json, b.revision FROM (SELECT id, result_json FROM conversation_artifacts WHERE ${where}) a
          JOIN saved_visit_question_refs b ON b.artifact_id = a.id`,
        bindings,
      )
    : { rows: [] };
  await reduce();
  for (const { id, result_json, revision } of bookmarks) {
    if (typeof id !== 'string' || revisionOf(result_json) !== revision)
      continue;
    const { rows } = await tx.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id = ?',
      [id],
    );
    const next = revisionOf(rows[0]?.result_json);
    if (next)
      await tx.execute(
        'UPDATE saved_visit_question_refs SET revision = ? WHERE artifact_id = ?',
        [next, id],
      );
  }
}
