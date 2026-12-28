import type { SqlExecutor } from '@orot/storage';
import { conversationMaterialKind } from '../generatedReports/conversationMaterialKind';
import { answerClosed } from './rewrittenAnswer';

export type AnswerCopy = {
  readonly id: string;
  readonly session: string;
  readonly date: string;
  readonly text: string;
};

export type QuestionCopies = {
  answers: AnswerCopy[];
  reports: number;
  memories: number;
  calls: number;
};

export type CopyChoice = {
  readonly notice: QuestionCopies;
  readonly selected: ReadonlySet<string>;
  skipped: number;
};

export function emptyQuestionCopies(): QuestionCopies {
  return { answers: [], reports: 0, memories: 0, calls: 0 };
}

// Keep the user's deletion choice attached to one submission's baseline array.
// Never serialize excerpts or selections into saved questions, evidence, or model input.
const choices = new WeakMap<object, CopyChoice>();

export function reviewedBaseline<T>(
  rows: readonly T[],
  choice: CopyChoice | true,
) {
  if (choice === true) return rows;
  const submission = rows.slice();
  choices.set(submission, choice);
  return submission;
}

export const reviewedChoice = (rows: object) => choices.get(rows);

type Target = { ids: readonly string[] } | { appointment: string };

/**
 * Collect both the current saved question text and the original candidate text
 * from each preparing answer so edited questions match copies of either wording,
 * keeping each question's own baseline timestamp rather than a single global minimum.
 */
async function words(tx: SqlExecutor, target: Target, archive: boolean) {
  const saved = await tx.execute(
    `SELECT id,
            json_extract(payload_json, '$.questionText') AS sentence,
            COALESCE(
              json_extract(payload_json, '$.recordedAt'),
              json_extract(payload_json, '$.effectiveAt'),
              json_extract(payload_json, '$.ingestedAt'),
              ''
            ) AS recorded_at
     FROM visit_questions
     WHERE json_valid(payload_json) AND ${
       'ids' in target
         ? 'id IN (SELECT value FROM json_each(?))'
         : "json_extract(payload_json, '$.appointmentId') = ?"
     }`,
    ['ids' in target ? JSON.stringify(target.ids) : target.appointment],
  );
  const ids = JSON.stringify(saved.rows.map(row => row.id));
  const originals = archive
    ? (
        await tx.execute(
          `SELECT json_extract(c.value, '$.identity.id') AS question_id,
                  a.created_at,
                  json_extract(c.value, '$.questionText') AS sentence
           FROM conversation_artifacts a,
           json_each(CASE WHEN json_valid(a.result_json) THEN a.result_json END, '$.visitQuestions.candidates') c
           WHERE json_extract(c.value, '$.identity.id') IN (SELECT value FROM json_each(?))`,
          [ids],
        )
      ).rows
    : [];

  // Map each question ID to the earliest timestamp of its preparing answer(s).
  const preparedSinceByQuestion = new Map<string, string>();
  for (const row of originals) {
    const questionId = String(row.question_id);
    const createdAt = String(row.created_at);
    const existing = preparedSinceByQuestion.get(questionId);
    if (existing === undefined || createdAt < existing) {
      preparedSinceByQuestion.set(questionId, createdAt);
    }
  }

  // Track the earliest baseline timestamp per unique sentence so an answer
  // predating question B is not matched just because an earlier question A is
  // deleted in the same batch.
  const sinceBySentence = new Map<string, string>();
  const addSentence = (sentence: unknown, since: string) => {
    if (typeof sentence !== 'string' || !sentence.trim()) return;
    const existing = sinceBySentence.get(sentence);
    if (existing === undefined || since < existing) {
      sinceBySentence.set(sentence, since);
    }
  };

  for (const row of saved.rows) {
    const questionId = String(row.id);
    const since =
      preparedSinceByQuestion.get(questionId) ?? String(row.recorded_at ?? '');
    addSentence(row.sentence, since);
  }
  for (const row of originals) {
    const questionId = String(row.question_id);
    const since =
      preparedSinceByQuestion.get(questionId) ?? String(row.created_at);
    addSentence(row.sentence, since);
  }

  const entries = [...sinceBySentence.entries()];
  return {
    sentences: JSON.stringify(entries.map(([sentence]) => sentence)),
    entries,
  };
}

/**
 * Find word-for-word copies of the target visit questions across later ordinary
 * conversation answers, reports, memories, and voice call captions.
 *
 * A source link alone only indicates visibility, not that a question was quoted.
 * Each matching result is counted once across all deleted questions and wording
 * pairs; Disease Possibility and Health Pattern answers count only as reports,
 * and closed rewritten answers (`answerClosed`) are excluded from every reader.
 */
export async function questionCopies(
  tx: SqlExecutor,
  target: Target,
  answersOnly = false,
): Promise<QuestionCopies> {
  const tables = new Set(
    (
      await tx.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).rows.map(row => row.name),
  );
  const archive = tables.has('conversation_artifacts');
  const { sentences, entries } = await words(tx, target, archive);
  const result = emptyQuestionCopies();
  if (!entries.length) return result;

  const matches = (text: string) =>
    `EXISTS (SELECT 1 FROM json_each(?) w WHERE instr(${text}, w.value) > 0)`;

  if (archive) {
    const notDeleted = tables.has('conversation_deleted_artifacts')
      ? ' AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)'
      : '';
    const notRemovedSession = tables.has(
      'conversation_artifact_removed_sessions',
    )
      ? ' AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = a.session_id)'
      : '';
    // Closed answers (rewritten visitQuestions or healthPattern) are unreadable
    // everywhere; ordinary rewritten answers remain visible and selectable.
    const notClosed = tables.has('conversation_invalid_parents')
      ? ` AND NOT ${answerClosed('a')}`
      : '';
    const rows = await tx.execute(
      `SELECT a.id, a.created_at, a.session_id,
              json_extract(a.result_json, '$.answer') AS body,
              ${conversationMaterialKind(tables)} AS report
       FROM conversation_artifacts a
       JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
       JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
       WHERE json_valid(a.result_json)
         AND json_extract(a.result_json, '$.status') = 'complete'
         AND json_type(a.result_json, '$.visitQuestions') IS NULL
         AND json_type(a.result_json, '$.healthSummary') IS NULL
         AND json_type(a.result_json, '$.dailyReport') IS NULL
         ${notDeleted}${notRemovedSession}${notClosed}
         AND ${matches("json_extract(a.result_json, '$.answer')")}
       ORDER BY a.created_at, a.id`,
      [sentences],
    );
    for (const row of rows.rows) {
      if (row.report) {
        result.reports++;
        continue;
      }
      const createdAt = String(row.created_at);
      const body = String(row.body);
      if (
        entries.some(
          ([sentence, since]) => body.includes(sentence) && createdAt >= since,
        )
      ) {
        result.answers.push({
          id: String(row.id),
          session: String(row.session_id),
          date: createdAt,
          text: body,
        });
      }
    }
  }

  if (answersOnly) return result;

  const count = async (table: string, condition: string) =>
    tables.has(table)
      ? Number(
          (
            await tx.execute(
              `SELECT count(*) AS n FROM ${table} WHERE ${condition}`,
              [sentences],
            )
          ).rows[0].n,
        )
      : 0;

  result.memories = await count(
    'agent_memory_records',
    `json_valid(record_json) AND ${matches("json_extract(record_json, '$.text')")}`,
  );
  result.calls = await count(
    'conversation_voice_observed_captions',
    `json_valid(caption_json) AND EXISTS (SELECT 1 FROM json_each(caption_json, '$.lines') l WHERE ${matches("json_extract(l.value, '$.text')")})`,
  );
  result.reports += await count(
    'symptom_summary_runs',
    `json_valid(result_json) AND EXISTS (SELECT 1 FROM json_tree(result_json) part WHERE part.type = 'text' AND ${matches('part.atom')})`,
  );
  return result;
}
