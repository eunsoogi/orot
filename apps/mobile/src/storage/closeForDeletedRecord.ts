import type { VisitQuestionCreate } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import type { ConversationArtifact } from './conversationArtifactCodec';
import {
  citingReportStatements,
  savedAnswer,
} from './conversationSourceWithdrawals';
import { recordGone, tablesIn } from './deletableRecords';
import { hasPeriodRecordMarks, periodRecordMarks } from './periodRecordOwners';
import { readRecordsDeleted } from './readRecordsDeleted';

/** The deletion triggers close a saved result to models. These close one that is
 * saved only after a record that it read was deleted, by the same marks. The
 * person still sees the result as it was written. */
const closeByPeriod = (tx: SqlExecutor, id: string, kinds: readonly string[]) =>
  tx.execute(
    `INSERT INTO ${periodRecordMarks} (report_kind, report_id, closed)
      SELECT value, ?2, 1 FROM json_each(?1) WHERE true
      ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1`,
    [JSON.stringify(kinds), id],
  );
const periodDeleted = async (
  tx: SqlExecutor,
  periods: AnswerReads['periods'],
  requestId?: string,
) =>
  periods.length > 0 &&
  (await hasPeriodRecordMarks(tx)) &&
  (await readRecordsDeleted(tx, { records: [], periods }, requestId));

/** Call this once the answer is committed. */
export async function closeSavedAnswer(
  tx: SqlExecutor,
  { id, sources }: ConversationArtifact,
) {
  if (!sources.length) return;
  const periods = sources.flatMap(source =>
    'kind' in source && source.kind === 'health_context_period' ? [source] : [],
  );
  if ((await periodDeleted(tx, periods, id)) === true)
    await closeByPeriod(tx, id, [
      'generated_conversation',
      'deleted:generated_conversation',
    ]);
  // These statements remove an answer that did not finish. That one stays.
  const { rows } = await tx.execute(
    `SELECT kind, id FROM (SELECT record_kind AS kind, record_id AS id
      FROM conversation_artifact_sources WHERE artifact_id = ?1) read
      WHERE kind NOT IN ('generated_summary', 'generated_conversation', 'generated_research')
        AND ${savedAnswer('?1')} AND ${recordGone(await tablesIn(tx))}`,
    [id],
  );
  if (!rows.length) return;
  const gone = JSON.stringify(rows.map(row => [row.kind, row.id]));
  for (const statement of citingReportStatements(
    `s.artifact_id = ?1 AND EXISTS (SELECT 1 FROM json_each(?2) gone
      WHERE json_extract(gone.value, '$[0]') = s.record_kind AND json_extract(gone.value, '$[1]') = s.record_id)`,
  ))
    await tx.execute(statement.replace(/;\s*$/u, ''), [id, gone]);
}

/** Call this before the memory of the visit is prepared, which leaves out a
 * closed question. A stored question already carries its mark. A question can be
 * saved from an answer of an earlier start of the app. When a deletion since then
 * may concern its period, no model reads it. */
export async function closeNewQuestions(
  tx: SqlExecutor | undefined,
  questions: readonly VisitQuestionCreate[],
  stored: ReadonlyMap<string, unknown>,
) {
  if (!tx) return;
  for (const { id, healthContextSources = [] } of questions)
    if (!stored.has(id) && (await periodDeleted(tx, healthContextSources)))
      await closeByPeriod(tx, id, ['visit_question']);
}
