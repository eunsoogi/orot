import type { SqlExecutor } from '@orot/storage';

/** Opaque IDs of the prepared questions that a person deleted. */
export const DELETED_VISIT_QUESTIONS = 'deleted_generated_visit_questions';
/** Saved answers that lost some of their questions, by ID only. `deletion`
 * grows with every such deletion, so each one can be told from those before. */
export const REDUCED_VISIT_ANSWERS = 'visit_answers_with_deleted_questions';

/** The triggers on saved answers read and write both tables. */
export async function ensureVisitQuestionDeletions(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS deleted_generated_visit_questions (
    id TEXT PRIMARY KEY NOT NULL
  )`);
  await tx.execute(`CREATE TABLE IF NOT EXISTS visit_answers_with_deleted_questions (
    id TEXT PRIMARY KEY NOT NULL, deletion INTEGER NOT NULL
  ) WITHOUT ROWID`);
}

const questions = "'$.visitQuestions.candidates'";
const opening = "'$.initialResponse'";
const rest = (row: string) =>
  `json_remove(${row}.result_json, ${questions}, ${opening})`;

/** SQL condition for a trigger: this update only took Visit Questions out of an
 * answer, because the person deleted them (see deletePreparedVisitQuestions).
 * The remaining ones are the same, in the same order. The short opening goes
 * with the first deletion, because a model wrote it and it can repeat one of
 * them. Any other difference means that the answer was rewritten. */
export const visitQuestionsTakenOut = `coalesce(OLD.id IS NEW.id AND OLD.session_id IS NEW.session_id AND OLD.created_at IS NEW.created_at
      AND CASE WHEN json_valid(OLD.result_json) AND json_valid(NEW.result_json) THEN
        ${rest('OLD')} IS ${rest('NEW')}
        AND json_type(NEW.result_json, ${opening}) IS NULL
        AND json_array_length(NEW.result_json, ${questions}) BETWEEN 1 AND json_array_length(OLD.result_json, ${questions}) - 1
        AND json_extract(NEW.result_json, ${questions}) IS (SELECT json_group_array(json(value)) FROM json_each(OLD.result_json, ${questions})
          WHERE value IN (SELECT value FROM json_each(NEW.result_json, ${questions})))
        AND NOT EXISTS (SELECT 1 FROM json_each(OLD.result_json, ${questions}) gone
          WHERE gone.value NOT IN (SELECT value FROM json_each(NEW.result_json, ${questions}))
            AND NOT EXISTS (SELECT 1 FROM ${DELETED_VISIT_QUESTIONS} d WHERE d.id = json_extract(gone.value, '$.identity.id'))) END, 0)`;

/** Trigger statements for such an update: remember it, and erase the copy of
 * the opening that the request kept. */
export const keepReducedAnswer = `INSERT INTO ${REDUCED_VISIT_ANSWERS} (id, deletion)
      SELECT OLD.id, (SELECT coalesce(max(deletion), 0) + 1 FROM ${REDUCED_VISIT_ANSWERS}) WHERE ${visitQuestionsTakenOut}
      ON CONFLICT (id) DO UPDATE SET deletion = excluded.deletion;
      UPDATE conversation_requests SET reviewed_opening_json = NULL
      WHERE id = OLD.id AND reviewed_opening_json IS NOT NULL AND ${visitQuestionsTakenOut};`;

/** SQL condition: some questions of the saved answer `id` were deleted. */
export const answerReduced = (id: string) =>
  `EXISTS (SELECT 1 FROM ${REDUCED_VISIT_ANSWERS} reduced WHERE reduced.id = ${id})`;

const citations = {
  generated_summary: ['symptom_summary_sources', 'summary_id', ''],
  generated_conversation: ['conversation_artifact_sources', 'artifact_id', ''],
  // Results name a research row by this prefix and its integer ID.
  generated_research: [
    'research_artifact_sources',
    'artifact_id',
    "'research-' || ",
  ],
} as const;
/** SQL condition: the result `id` cites an answer that lost some questions. */
export const builtOnReducedAnswer = (
  kind: keyof typeof citations,
  id: string,
) => {
  const [table, owner, prefix] = citations[kind];
  return `EXISTS (SELECT 1 FROM ${table} earlier
    WHERE ${prefix}earlier.${owner} = ${id} AND earlier.record_kind = 'generated_conversation' AND ${answerReduced('earlier.record_id')})`;
};
