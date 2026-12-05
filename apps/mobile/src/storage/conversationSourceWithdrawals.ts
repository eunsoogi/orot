import type { SqlExecutor } from '@orot/storage';
import { replaceTriggerDefinition } from './triggerDefinition';
import { completeSummaryDeletion } from './summaryDeletionPolicy';

/** A saved chat answer stays as it was generated. When a source it cites
 * directly is deleted or changed after the save commits, the answer row is
 * kept and the cited source is recorded here as withdrawn; the archive then
 * withdraws only the evidence that cited it. Strict reads (tools, bookmarks,
 * new answers) still reject the answer because its cited source is gone. */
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

/** A committed ordinary chat answer. Answers that carry a saved report
 * (Disease Possibility original, visit questions) and uncommitted rows such
 * as task cards keep their existing whole-row removal. */
const chatAnswer = (
  id: string,
) => `EXISTS (SELECT 1 FROM conversation_artifacts wa
      JOIN conversation_completions wc ON wc.message_id = wa.id AND wc.request_id = wa.id AND wc.session_id = wa.session_id
      WHERE wa.id = ${id} AND NOT coalesce(CASE WHEN json_valid(wa.result_json) THEN
        json_type(wa.result_json, '$.possibilityOriginal') = 'object' OR json_type(wa.result_json, '$.visitQuestions') = 'object' END, 0))`;

/** Trigger statements for direct citation edges matched by `where` (a
 * condition on `conversation_artifact_sources` aliased `alias`, or unaliased
 * when `alias` is the table name). A chat answer records the edge as
 * withdrawn and stays. Every other matched artifact, and the generated
 * reports and summaries built on a matched artifact, are removed as before;
 * follow-up chat answers built on it stay. With `committed: false` (a
 * marker staged before the deletion commits, which a later stage can still
 * fail) chat answers and what was built on them are left unchanged. */
export function withdrawCitedSources(
  where: string,
  alias = 's',
  committed = true,
) {
  const from = `${edges}${alias === edges ? '' : ` ${alias}`}`;
  if (!committed)
    return `DELETE FROM conversation_artifacts WHERE id IN (SELECT ${alias}.artifact_id FROM ${from} WHERE (${where})) AND NOT ${chatAnswer('conversation_artifacts.id')};`;
  const lineage = `WITH RECURSIVE wd(kind, id) AS (
      SELECT 'generated_conversation', ${alias}.artifact_id FROM ${from} WHERE (${where})
      UNION SELECT 'generated_summary', ws.summary_id FROM symptom_summary_sources ws JOIN wd ON ws.record_kind = wd.kind AND ws.record_id = wd.id
      UNION SELECT 'generated_conversation', we.artifact_id FROM conversation_artifact_sources we JOIN wd ON we.record_kind = wd.kind AND we.record_id = wd.id)`;
  // An enclosing UPSERT overrides a trigger's conflict policy, so skip
  // existing rows explicitly instead of relying on OR IGNORE.
  return `INSERT INTO conversation_artifact_withdrawn_sources (artifact_id, record_kind, record_id)
      SELECT ${alias}.artifact_id, ${alias}.record_kind, ${alias}.record_id FROM ${from} WHERE (${where}) AND ${chatAnswer(`${alias}.artifact_id`)}
      AND NOT EXISTS (SELECT 1 FROM conversation_artifact_withdrawn_sources w WHERE w.artifact_id = ${alias}.artifact_id AND w.record_kind = ${alias}.record_kind AND w.record_id = ${alias}.record_id);
      DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (${lineage} SELECT id FROM wd WHERE kind = 'generated_summary');
      DELETE FROM conversation_artifacts WHERE id IN (${lineage} SELECT id FROM wd WHERE kind = 'generated_conversation') AND NOT ${chatAnswer('conversation_artifacts.id')};`;
}

/** Display-only: withdrawn record IDs per saved answer, in one read. */
export async function readWithdrawnSourceIds(
  tx: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const withdrawn = new Map<string, Set<string>>();
  if (!ids.length) return withdrawn;
  const { rows } = await tx.execute(
    `SELECT artifact_id, record_id FROM conversation_artifact_withdrawn_sources
     WHERE artifact_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  for (const row of rows) {
    if (
      typeof row.artifact_id !== 'string' ||
      typeof row.record_id !== 'string'
    )
      continue;
    const set = withdrawn.get(row.artifact_id) ?? new Set<string>();
    set.add(row.record_id);
    withdrawn.set(row.artifact_id, set);
  }
  return withdrawn;
}
