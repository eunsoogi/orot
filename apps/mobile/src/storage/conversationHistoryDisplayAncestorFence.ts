import type { SqlExecutor } from '@orot/storage';
import { reportSourceEdited } from './savedReportSourceEdits';

/** Check only negative, durable removal metadata of generated parents. There is no source body,
 * snapshot freshness, parent content, revision, or existence requirement.
 * Conversation parent edges are persisted at save and carry transitive Hide. */
export async function suppressExplicitlyRemovedHistory(
  tx: SqlExecutor,
  ids: readonly string[],
) {
  if (!ids.length) return [];
  // A parent that is only out of date (its source was edited in place) is not
  // removed. A directly cited record's removal withdraws only its evidence (see
  // conversationSourceWithdrawals); only a removed generated parent hides
  // the answer that was built from it.
  const markers = ['source_deletion_tombstones', 'agent_memory_removed_sources']
    .map(
      table => `EXISTS (SELECT 1 FROM ${table} m
        WHERE conversation_artifact_sources.record_kind IN ('generated_summary','generated_research','generated_conversation')
            AND m.source_id = 'generated-artifact:' || conversation_artifact_sources.record_kind || ':' || conversation_artifact_sources.record_id${
              // This table also stops the memory saved from an edited parent.
              table === 'agent_memory_removed_sources'
                ? `
            AND NOT (record_kind = 'generated_summary' AND ${reportSourceEdited('generated_summary', 'record_id')})
            AND NOT (record_kind = 'generated_conversation' AND ${reportSourceEdited('generated_conversation', 'record_id')})
            AND NOT (record_kind = 'generated_research' AND ${reportSourceEdited('generated_research', 'record_id')})`
                : ''
            })`,
    )
    .join(' OR ');
  const { rows } = await tx.execute(
    `SELECT * FROM (WITH RECURSIVE ownership(root, artifact_id) AS (
       SELECT value, value FROM json_each(?)
       UNION
       SELECT p.root, e.record_id FROM ownership p JOIN conversation_artifact_sources e
         ON e.artifact_id = p.artifact_id AND e.record_kind = 'generated_conversation'
     )
     SELECT DISTINCT p.root AS id FROM ownership p
     WHERE EXISTS (SELECT 1 FROM conversation_artifact_sources WHERE artifact_id = p.artifact_id
       AND ((record_kind = 'generated_summary' AND NOT ${reportSourceEdited('generated_summary', 'record_id')} AND EXISTS (
         SELECT 1 FROM conversation_invalid_summaries s WHERE s.id = record_id
       )) OR ${markers}))
     OR (p.artifact_id <> p.root AND (
        EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id = p.artifact_id)
        OR EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = p.artifact_id)
        OR EXISTS (SELECT 1 FROM conversation_artifacts a
           JOIN conversation_artifact_sessions s ON s.id = a.session_id
           WHERE a.id = p.artifact_id AND (s.hidden <> 0 OR EXISTS (
             SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id
           )))
     )))`,
    [JSON.stringify(ids)],
  );
  return rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : []));
}
