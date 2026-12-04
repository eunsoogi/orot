import type { SqlExecutor } from '@orot/storage';

export class AuthoredVisitAnswerDeletionError extends Error {}

/** The delete cascades only remove official answers and history. Compare protected
 * row counts inside the write transaction so indirect and legacy edges cannot
 * drop a user-authored answer, even if the current revision is an AI answer. */
export async function preserveAuthoredVisitAnswers(
  tx: SqlExecutor,
  remove: () => Promise<boolean>,
): Promise<boolean> {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='visit_question_records'",
  );
  if (!rows.length) return remove();

  const count = async () => {
    const authored = `json_extract(payload_json,'$.sourceMethod') IS NOT 'ai_generated'
      OR json_extract(payload_json,'$.editOrigin') IS NOT 'ai_analysis'`;
    const result = await tx.execute(
      `SELECT (SELECT count(*) FROM visit_question_records WHERE ${authored}) +
        (SELECT count(*) FROM visit_question_record_history WHERE ${authored}) AS authored_count`,
    );
    return result.rows[0]?.authored_count;
  };

  const before = await count();
  const deleted = await remove();
  const after = await count();
  if (typeof before !== 'number' || before !== after)
    throw new AuthoredVisitAnswerDeletionError(
      'Generated material deletion would remove an authored official visit answer.',
    );
  return deleted;
}
