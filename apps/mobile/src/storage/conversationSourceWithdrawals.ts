import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import {
  generatedConversationDescendants,
  generatedSummaryDescendants,
} from './generatedArtifactDescendants';
import { closeCitingVoiceDeliveries } from './periodRecordMarks';
import { onlyMarkingMemory } from './reviewedMemoryDeletion';
import { completeSummaries } from './summaryDeletionPolicy';
import { recordMarkedDeleted } from './typedDeletionMarkers';
import {
  recordReportSourceEdits,
  reportSourceEdited,
} from './savedReportSourceEdits';

/** A saved chat answer stays as it was generated. When a source that an
 * ordinary answer cites directly is deleted or changes after the save commits
 * (see retainCitingReports), the answer row is kept and the cited source is
 * recorded here as withdrawn; the archive then withdraws only the evidence
 * that cited it. Strict reads (tools, bookmarks, new answers) still reject the
 * answer because its cited source is gone. */
export async function setupConversationSourceWithdrawals(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS conversation_artifact_withdrawn_sources (
    artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL,
    PRIMARY KEY (artifact_id, record_kind, record_id)) WITHOUT ROWID`);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_artifact_withdrawals_removed AFTER DELETE ON conversation_artifacts BEGIN
    DELETE FROM conversation_artifact_withdrawn_sources WHERE artifact_id = OLD.id; END`,
  );
}

const edges = 'conversation_artifact_sources';

/** SQL condition: `id` is a committed answer, not a task card or a draft. */
export const savedAnswer = (
  id: string,
  condition = '',
) => `EXISTS (SELECT 1 FROM conversation_artifacts wa
      JOIN conversation_completions wc ON wc.message_id = wa.id AND wc.request_id = wa.id AND wc.session_id = wa.session_id
      WHERE wa.id = ${id}${condition})`;

/** A committed ordinary chat answer. Answers that carry a saved report
 * (Disease Possibility original, visit questions) and uncommitted rows such
 * as task cards keep their existing whole-row removal on deletion. */
export const chatAnswer = (id: string) =>
  savedAnswer(
    id,
    ` AND NOT coalesce(CASE WHEN json_valid(wa.result_json) THEN
        json_type(wa.result_json, '$.possibilityOriginal') = 'object' OR json_type(wa.result_json, '$.visitQuestions') = 'object' END, 0)`,
  );

/** A chat answer that is itself a saved Daily Summary, Health Record Summary
 * or older Disease Possibility report. */
const reportAnswer = (id: string) =>
  savedAnswer(
    id,
    ` AND coalesce(CASE WHEN json_valid(wa.result_json) THEN
        json_type(wa.result_json, '$.dailyReport') = 'object' OR json_type(wa.result_json, '$.healthSummary') = 'object'
        OR json_extract(wa.result_json, '$.entryIntent') = 'possibilities' END, 0)`,
  );

// An enclosing UPSERT overrides a trigger's conflict policy, so skip
// existing rows explicitly instead of relying on OR IGNORE.
const withdrawEdges = (
  from: string,
  where: string,
  alias: string,
  condition = '',
) => `INSERT INTO conversation_artifact_withdrawn_sources (artifact_id, record_kind, record_id)
      SELECT ${alias}.artifact_id, ${alias}.record_kind, ${alias}.record_id FROM ${from} WHERE (${where}) AND ${chatAnswer(`${alias}.artifact_id`)}${condition}
      AND NOT EXISTS (SELECT 1 FROM conversation_artifact_withdrawn_sources w WHERE w.artifact_id = ${alias}.artifact_id AND w.record_kind = ${alias}.record_kind AND w.record_id = ${alias}.record_id);`;

/** SQL condition: `id` goes with its source, because it was never committed. */
export const removedWithSource = (id: string) =>
  `NOT ${savedAnswer(id)} AND NOT ${onlyMarkingMemory}`;

/** Remove only the uncommitted rows among the artifacts in `select`. */
export const removeUncommittedAnswers = (select: string) =>
  `DELETE FROM conversation_artifacts WHERE id IN (${select}) AND ${removedWithSource('conversation_artifacts.id')};`;

/** Trigger statements for a cited record or reviewed memory that was edited or
 * deleted, by the person or by Apple Health sync. `where` is a condition on
 * `conversation_artifact_sources` aliased `alias`, or unaliased when `alias` is
 * the table name. Its committed reports, and those built on
 * them, keep their text and links and are closed to new use. An ordinary chat
 * answer still withdraws the citation, and uncommitted rows are still
 * removed. What a voice call was given from the source closes with it. */
export const retainCitingReports = (where: string, alias = 's') =>
  [
    ...citingReportStatements(where, alias),
    alias === edges
      ? closeCitingVoiceDeliveries(
          where.replaceAll(edges, 'conversation_voice_delivery_sources'),
          '',
        )
      : closeCitingVoiceDeliveries(where, 's'),
  ].join('\n      ');

/** The same as single statements, without the voice calls. */
export function citingReportStatements(where: string, alias = 's') {
  const from = `${edges}${alias === edges ? '' : ` ${alias}`}`;
  const lineage = `WITH RECURSIVE wd(kind, id, chat) AS (
      SELECT 'generated_conversation', ${alias}.artifact_id, ${chatAnswer(`${alias}.artifact_id`)} FROM ${from} WHERE (${where})
      UNION SELECT 'generated_summary', ws.summary_id, 0 FROM symptom_summary_sources ws JOIN wd ON ws.record_kind = wd.kind AND ws.record_id = wd.id
      UNION SELECT 'generated_conversation', we.artifact_id, wd.chat AND ${chatAnswer('we.artifact_id')} FROM conversation_artifact_sources we JOIN wd ON we.record_kind = wd.kind AND we.record_id = wd.id)`;
  // Follow-up answers built only on chat answers stay usable, as on deletion.
  const conversations = `${lineage} SELECT id FROM wd WHERE kind = 'generated_conversation' AND chat = 0`;
  const summaries = `${lineage} SELECT id FROM wd WHERE kind = 'generated_summary'`;
  return [
    removeUncommittedAnswers(conversations),
    withdrawEdges(
      from,
      where,
      alias,
      ` AND NOT ${reportAnswer(`${alias}.artifact_id`)}`,
    ),
    recordReportSourceEdits(
      'generated_conversation',
      `SELECT ${alias}.artifact_id AS id FROM ${from} WHERE (${where}) AND ${reportAnswer(`${alias}.artifact_id`)} AND ${chatAnswer(`${alias}.artifact_id`)}`,
      false,
    ),
    recordReportSourceEdits('generated_conversation', conversations),
    ...closeSummaryStatements(summaries),
  ];
}

/** Trigger statements for a saved result that is deleted. Everything committed
 * that was built on it, directly or through other results, keeps its text and
 * is closed to new use. The receipts come first, because removing the
 * uncommitted rows takes their edges. */
export const retainBuiltResults = (
  kind: 'generated_summary' | 'generated_conversation',
  id = 'OLD.id',
) => {
  const answers = generatedConversationDescendants(kind, id);
  return `${markEditedSummaries(completeSummaries(generatedSummaryDescendants(kind, id)))}
      ${recordReportSourceEdits('generated_conversation', answers)}
      ${removeUncommittedAnswers(answers)}`;
};

/** Close the summaries in `select` to new use while their text stays: the
 * receipt first, then the marker whose triggers read it. Those triggers may
 * already have closed a later row of `select`, which was read before them. */
export const closeSummaryStatements = (select: string) =>
  [
    recordReportSourceEdits('generated_summary', select),
    `INSERT INTO conversation_invalid_summaries (id)
      SELECT DISTINCT edited.id FROM (${select}) edited
      WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries known WHERE known.id = edited.id)
      ON CONFLICT (id) DO NOTHING;`,
  ] as const;

export const markEditedSummaries = (select: string) =>
  closeSummaryStatements(select).join('\n      ');

/** A summary closed by an edited or deleted record keeps the committed answers built on
 * it, closed to new use. The marker of a rewritten summary still removes them.
 * That of a deleted one leaves them to conversation_summary_removed. */
export async function setupMarkedSummaryAnswers(tx: SqlExecutor) {
  const direct = `SELECT artifact_id FROM ${edges} WHERE record_kind = 'generated_summary' AND record_id = NEW.id`;
  const edited = reportSourceEdited('generated_summary', 'NEW.id');
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_summary_invalidated AFTER INSERT ON conversation_invalid_summaries BEGIN
    DELETE FROM conversation_artifacts WHERE id IN (${direct}) AND NOT (${edited} AND NOT (${removedWithSource('conversation_artifacts.id')}))
      AND EXISTS (SELECT 1 FROM symptom_summary_runs parent WHERE parent.id = NEW.id);
    ${recordReportSourceEdits(
      'generated_conversation',
      `WITH RECURSIVE built(id) AS (${direct}
        UNION SELECT s.artifact_id FROM ${edges} s JOIN built ON s.record_kind = 'generated_conversation' AND s.record_id = built.id)
      SELECT id FROM built WHERE ${edited}`,
    )} END`,
  );
}

/** SQL condition on a citation `s`: the rows above are written for it once the
 * deletion of the record is finished. A deletion can stop after its first step,
 * and the answer then already shows what it shows afterwards. */
const withdrawnByMark = `s.record_kind NOT IN ('', 'identity', 'reviewed_memory', 'generated_summary', 'generated_conversation', 'generated_research')
      AND (${recordMarkedDeleted('s.record_id', 's.record_kind')})
      AND ${chatAnswer('s.artifact_id')} AND NOT ${reportAnswer('s.artifact_id')}`;

/** Display-only: keep each receipt’s typed identity, without assigning a reason. */
export async function readWithdrawnSources(
  tx: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly { kind: string; id: string }[]>> {
  const withdrawn = new Map<string, { kind: string; id: string }[]>();
  if (!ids.length) return withdrawn;
  const { rows } = await tx.execute(
    `SELECT artifact_id, record_kind, record_id FROM conversation_artifact_withdrawn_sources
     WHERE artifact_id IN (SELECT value FROM json_each(?1))
     UNION SELECT s.artifact_id, s.record_kind, s.record_id FROM ${edges} s
     WHERE s.artifact_id IN (SELECT value FROM json_each(?1)) AND ${withdrawnByMark}`,
    [JSON.stringify(ids)],
  );
  for (const row of rows) {
    if (
      typeof row.artifact_id !== 'string' ||
      typeof row.record_kind !== 'string' ||
      typeof row.record_id !== 'string'
    )
      continue;
    const sources = withdrawn.get(row.artifact_id) ?? [];
    sources.push({ kind: row.record_kind, id: row.record_id });
    withdrawn.set(row.artifact_id, sources);
  }
  return withdrawn;
}
