import type { SqlExecutor } from './sql';
import { STORAGE_TABLES } from './contracts';
import { everyRecordMarkedDeleted, recordMarkedDeleted } from './deletionMarks';
import {
  removedRecordReferencePredicate,
  SOURCE_DELETION_TOMBSTONES_TABLE,
} from './sourceDeletionReferences';

const answers = 'visit_question_records';
const history = 'visit_question_record_history';

/** Everything an answer edit writes. The question, its sources and the AI
 * origin of the record are not part of it. */
const withoutAnswer = (payload: string) =>
  `json_remove(${payload}, '$.answer', '$.revision', '$.editOrigin', '$.recordedAt', '$.ingestedAt')`;

/** The same record without the transcript quotations and AI summaries it took
 * from its recording. `indeterminate` is the status that claims nothing about
 * the recording, and the schema requires one. */
const withoutTranscript = (payload: string) =>
  `json_set(${payload}, '$.automaticSource.result', json_object(
    'questionId', json_extract(${payload}, '$.automaticSource.result.questionId'),
    'status', 'indeterminate', 'questionEvidence', json('[]'), 'answers', json('[]')))`;

/** An authored answer that lost its question carries nothing of a source. */
const detached = (payload: string) => `(
  json_extract(${payload}, '$.sourceDeleted') IS 1
  AND json_extract(${payload}, '$.questionText') IS ''
  AND json_type(${payload}, '$.questionSources') IS NULL
  AND json_type(${payload}, '$.automaticSource') IS NULL
  AND json_type(${payload}, '$.analysisKey') IS NULL
  AND json_array_length(${payload}, '$.provenance.sourceRecordIds') IS 0)`;

/** The guards that keep deleted evidence out of the visit answers. A kept
 * answer still names its deleted source, so an update passes only when it
 * brings nothing back: the row changes its answer alone, or loses the
 * transcript of its recording. An insert passes only for the detached answer
 * that remains when the person deletes the list. */
export function visitAnswerGuardDefinitions() {
  const removed = removedRecordReferencePredicate(
    'visit_question_record',
    'NEW.payload_json',
    'NEW.id',
  );
  const definition = (operation: string, event: string, allowed: string) => {
    const name = `${answers}_reject_removed_reference_${operation}`;
    return {
      name,
      sql: `CREATE TRIGGER ${name}
       BEFORE ${event} ON ${answers} WHEN ${removed} AND NOT ${allowed}
       BEGIN SELECT RAISE(ABORT, 'Deleted evidence cannot be reinserted.'); END`,
    };
  };
  const next = withoutAnswer('NEW.payload_json');
  return [
    definition('insert', 'INSERT', detached('NEW.payload_json')),
    definition(
      'update',
      'UPDATE OF id, payload_json',
      `(OLD.id IS NEW.id AND (
        ${withoutAnswer('OLD.payload_json')} IS ${next}
        OR (json_type(OLD.payload_json, '$.automaticSource') IS 'object'
          AND ${withoutAnswer(withoutTranscript('OLD.payload_json'))} IS ${next})))`,
    ),
  ];
}

/** Trigger statements for the recording OLD.id. An answer that only the AI
 * wrote is a record extracted from that recording and goes with it. One that
 * the person edited is theirs: it stays without the transcript, also in its
 * earlier revisions. */
export function removeRecordingFromAnswers() {
  const from = (payload: string) =>
    `json_extract(${payload}, '$.automaticSource.recordingSourceId') = OLD.id`;
  const edited = `SELECT id FROM ${answers} WHERE ${from('payload_json')}`;
  return `DELETE FROM ${answers} WHERE ${from('payload_json')}
           AND json_extract(payload_json, '$.editOrigin') = 'ai_analysis';
         INSERT OR REPLACE INTO ${history} (record_id, revision, payload_json)
           SELECT record_id, revision, ${withoutTranscript('payload_json')}
           FROM ${history} WHERE record_id IN (${edited}) AND ${from('payload_json')};
         DELETE FROM ${history} WHERE record_id IN (${edited}) AND revision = (
           SELECT json_extract(kept.payload_json, '$.revision') FROM ${answers} kept
           WHERE kept.id = ${history}.record_id);
         UPDATE ${answers} SET payload_json = ${withoutTranscript('payload_json')}
           WHERE ${from('payload_json')};`;
  // The history is append-only and the update appends its own revision, so
  // that one revision leaves the history first.
}

/** SQL condition: the stored question `alias` rests on a deleted source. */
export const questionOutlivedSource = (alias: string) =>
  removedRecordReferencePredicate('visit_question', `${alias}.payload_json`, `${alias}.id`);

/** SQL condition: the stored row `alias`, or a source it names, is marked as
 * deleted while its row is still there. */
const restsOnMarkedSource = (kind: 'visit_question' | 'visit_question_record', alias: string) =>
  `(${recordMarkedDeleted(`${alias}.id`, `'${kind}'`)}
    OR EXISTS (SELECT 1 FROM json_each(${alias}.payload_json, '$.evidenceSpanIds') span
      WHERE ${recordMarkedDeleted('span.value', "'evidence_span'")})
    OR EXISTS (SELECT 1 FROM json_each(${alias}.payload_json, '$.provenance.sourceRecordIds') source
      WHERE ${everyRecordMarkedDeleted('source.value')}))`;

/** Whether a stored question or visit answer is kept for display only, because
 * it, or the question it answers, rests on a deleted source. Such a row used to
 * be deleted, so no model, tool or new result may read it. */
export async function visitRecordOutlivedSource(
  sql: SqlExecutor,
  kind: 'visit_question' | 'visit_question_record',
  id: string,
): Promise<boolean> {
  return (await visitRecordsOutlivedSource(sql, kind, [id])).size > 0;
}

/** Which of these stored questions or visit answers that is true for, with one
 * statement for all of them. */
export async function visitRecordsOutlivedSource(
  sql: SqlExecutor,
  kind: 'visit_question' | 'visit_question_record',
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set();
  const question = `(${questionOutlivedSource('question')} OR ${restsOnMarkedSource('visit_question', 'question')})`;
  const kept =
    kind === 'visit_question'
      ? `SELECT question.id FROM json_each(?) wanted CROSS JOIN visit_questions question
          WHERE question.id = wanted.value AND ${question}`
      : `SELECT answer.id FROM json_each(?) wanted CROSS JOIN ${STORAGE_TABLES[kind].table} answer
          WHERE answer.id = wanted.value AND (
          ${removedRecordReferencePredicate(kind, 'answer.payload_json', 'answer.id')}
          OR ${restsOnMarkedSource(kind, 'answer')}
          OR EXISTS (SELECT 1 FROM visit_questions question
            WHERE question.id = json_extract(answer.payload_json, '$.questionId') AND ${question}))`;
  const { rows } = await sql.execute(kept, [JSON.stringify(ids)]);
  return new Set(rows.map((row) => String(row.id)));
}

/** The references a new answer may still name: those of its question that
 * were not deleted. The deleted ones stay on the question itself. */
export async function withoutDeletedReferences(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<string[]> {
  const { rows } = await sql.execute(
    `SELECT source_id FROM ${SOURCE_DELETION_TOMBSTONES_TABLE}
     WHERE source_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  const deleted = new Set(rows.map((row) => row.source_id));
  return [...new Set(ids)].filter((id) => !deleted.has(id));
}
