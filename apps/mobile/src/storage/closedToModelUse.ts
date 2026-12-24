import type { SqlExecutor } from '@orot/storage';
import { removedGeneratedSource } from './conversationHistoryDisplayAncestorFence';
import {
  researchInvalid,
  researchTablesAvailable,
} from './savedReportDisplayAccess';
import { reportSourceEdited } from './savedReportSourceEdits';

const edges = 'conversation_artifact_sources';

/** The answer's own marks: it was deleted or closed, a source it cites was
 * edited or deleted, or a source of its request was removed. A receipt keeps
 * the text on display only. */
const ownMark = (id: string) =>
  [
    `EXISTS (SELECT 1 FROM conversation_deleted_artifacts m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_invalid_parents m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_artifact_withdrawn_sources m WHERE m.artifact_id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_request_sources x
      JOIN conversation_request_removed_sources m ON m.id = x.source_id WHERE x.request_id = ${id})`,
    reportSourceEdited('generated_conversation', id),
  ].join(' OR ');

/** The answer was removed: nothing may be built on it any more. */
const removedAnswer = (id: string) =>
  ['source_deletion_tombstones', 'agent_memory_removed_sources']
    .map(
      table => `EXISTS (SELECT 1 FROM ${table} m
        WHERE m.source_id = 'generated-artifact:generated_conversation:' || ${id})`,
    )
    .join(' OR ');

/**
 * The one rule for what a model may read of saved answers (#4624): an answer
 * is closed when it, one of its sources or any answer it was built on is
 * closed, or an answer it was built on is in a hidden or removed conversation.
 * Display asks less (see suppressExplicitlyRemovedHistory), so an answer can
 * stay on the screen and still be closed here.
 *
 * Returns common table expressions that end in `closed(id)`, for the answers
 * that `roots` selects. They read removal metadata only. One long conversation
 * links every answer to all answers before it, so each link is followed once,
 * and once more only when something is closed: every check is made per answer,
 * never per link. `barred` answers close only what was built on them, and
 * `built` holds only the links of answers that no direct link closes yet.
 * CROSS JOIN and MATERIALIZED keep SQLite from indexing every stored link.
 */
export async function closedToModelUse(sql: SqlExecutor, roots: string) {
  const research = (await researchTablesAvailable(sql))
    ? `LEFT JOIN research_artifacts r ON 'research-' || r.id = e.record_id
        WHERE e.record_kind = 'generated_research' AND (${researchInvalid})`
    : `WHERE e.record_kind = 'generated_research'`;
  return `line(id) AS (
      ${roots}
      UNION SELECT e.record_id FROM line l JOIN ${edges} e
        ON e.artifact_id = l.id AND e.record_kind = 'generated_conversation'
    ), marked(id) AS (
      SELECT l.id FROM line l WHERE ${ownMark('l.id')} OR ${removedGeneratedSource('l.id', true, true)}
      UNION SELECT l.id FROM line l CROSS JOIN ${edges} e ON e.artifact_id = l.id ${research}
    ), barred(id) AS (
      SELECT l.id FROM line l JOIN conversation_artifacts a ON a.id = l.id
      JOIN conversation_artifact_sessions s ON s.id = a.session_id
      WHERE s.hidden <> 0 OR EXISTS (
        SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id)
      UNION SELECT l.id FROM line l WHERE ${removedAnswer('l.id')}
    ), direct(id) AS (
      SELECT id FROM marked
      UNION SELECT l.id FROM line l WHERE l.id NOT IN (SELECT id FROM marked)
        AND EXISTS (SELECT 1 FROM ${edges} e WHERE e.artifact_id = l.id
          AND e.record_kind = 'generated_conversation' AND e.record_id IN (
            SELECT id FROM marked UNION SELECT id FROM barred))
    ), built(id, parent) AS MATERIALIZED (
      SELECT e.artifact_id, e.record_id FROM line l CROSS JOIN ${edges} e
        ON e.artifact_id = l.id AND e.record_kind = 'generated_conversation'
      WHERE l.id NOT IN (SELECT id FROM direct) AND EXISTS (SELECT 1 FROM direct)
    ), closed(id) AS (
      SELECT id FROM direct
      UNION SELECT b.id FROM closed c JOIN built b ON b.parent = c.id
    )`;
}

/** Which of these saved answers no model may read. */
export async function readClosedToModelUse(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set();
  const wanted = 'SELECT value FROM json_each(?1)';
  const { rows } = await sql.execute(
    // A leading SELECT keeps this a read for the protected read epoch.
    `SELECT * FROM (WITH RECURSIVE ${await closedToModelUse(sql, wanted)}
      SELECT id FROM closed WHERE id IN (${wanted}))`,
    [JSON.stringify(ids)],
  );
  return new Set(
    rows.flatMap(row => (typeof row.id === 'string' ? [row.id] : [])),
  );
}
