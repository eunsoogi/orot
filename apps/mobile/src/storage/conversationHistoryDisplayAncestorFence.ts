import type { SqlExecutor } from '@orot/storage';
import { reportSourceEdited } from './savedReportSourceEdits';

/** SQL condition: a generated result that the answer `artifact` (an SQL
 * expression) cites or was built on was removed. `citedOnly` leaves out the
 * earlier answers it was built on, for a caller that checks those once each. */
export function removedGeneratedSource(
  artifact: string,
  forNewUse: boolean,
  citedOnly = false,
) {
  // A summary parent whose row is still here was closed, not removed, and the
  // answer built on it keeps its own text. A directly cited record's removal
  // withdraws only its evidence (see conversationSourceWithdrawals); only a
  // removed generated parent hides the answer that was built from it.
  const summaryStays = forNewUse
    ? reportSourceEdited('generated_summary', 'record_id')
    : 'EXISTS (SELECT 1 FROM symptom_summary_runs kept WHERE kept.id = record_id)';
  const markers = ['source_deletion_tombstones', 'agent_memory_removed_sources']
    .map(
      table => `EXISTS (SELECT 1 FROM ${table} m
        WHERE conversation_artifact_sources.record_kind IN ('generated_summary','generated_research','generated_conversation')
            AND m.source_id = 'generated-artifact:' || conversation_artifact_sources.record_kind || ':' || conversation_artifact_sources.record_id${
              // This table also stops the memory saved from an edited parent.
              table === 'agent_memory_removed_sources'
                ? `
            AND NOT (record_kind = 'generated_summary' AND ${summaryStays})
            AND NOT (record_kind = 'generated_conversation' AND ${reportSourceEdited('generated_conversation', 'record_id')})
            AND NOT (record_kind = 'generated_research' AND ${reportSourceEdited('generated_research', 'record_id')})`
                : ''
            })`,
    )
    .join(' OR ');
  return `EXISTS (SELECT 1 FROM conversation_artifact_sources WHERE artifact_id = ${artifact}${citedOnly ? " AND record_kind IN ('generated_summary','generated_research')" : ''}
       AND ((record_kind = 'generated_summary' AND NOT ${summaryStays} AND EXISTS (
         SELECT 1 FROM conversation_invalid_summaries s WHERE s.id = record_id
       )) OR ${markers}))`;
}

/** Check only negative, durable removal metadata of generated parents. There is no source body,
 * snapshot freshness, parent content, revision, or existence requirement.
 * Display asks what saving asks: is one of the answer's own sources or one of
 * its direct parents removed? A more distant ancestor does not hide it.
 * For display, an answer with its own closing receipt stays: a parent that the
 * person deleted or hid takes no other saved result along. Without a receipt,
 * a removed parent still hides what an earlier build left behind.
 * With `forNewUse`, every ancestor counts, receipts of the answer do not,
 * conversation parent edges carry transitive Hide, and a summary parent that
 * was closed without a display receipt counts as removed as well: the answer
 * may be shown, but not used again.
 * `everyAncestor` alone keeps the receipts and Hide as display does, but still
 * looks past the direct parents. */
export async function suppressExplicitlyRemovedHistory(
  tx: SqlExecutor,
  ids: readonly string[],
  forNewUse = false,
  everyAncestor = forNewUse,
) {
  if (!ids.length) return [];
  const kept = forNewUse
    ? '0'
    : reportSourceEdited('generated_conversation', 'p.root', true);
  const hidden = forNewUse ? 's.hidden <> 0 OR ' : '';
  const ownOnly = everyAncestor ? '' : 'p.artifact_id = p.root AND';
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH RECURSIVE ownership(root, artifact_id) AS (
       SELECT value, value FROM json_each(?)
       UNION
       SELECT p.root, e.record_id FROM ownership p JOIN conversation_artifact_sources e
         ON ${ownOnly} e.artifact_id = p.artifact_id AND e.record_kind = 'generated_conversation'
     )
     SELECT DISTINCT p.root AS id FROM ownership p
     WHERE NOT ${kept} AND (${ownOnly} ${removedGeneratedSource('p.artifact_id', forNewUse)}
     OR (p.artifact_id <> p.root AND (
        EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id = p.artifact_id)
        OR EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = p.artifact_id)
        OR EXISTS (SELECT 1 FROM conversation_artifacts a
           JOIN conversation_artifact_sessions s ON s.id = a.session_id
           WHERE a.id = p.artifact_id AND (${hidden}EXISTS (
             SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id
           )))
     ))))`,
    [JSON.stringify(ids)],
  );
  return rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : []));
}
