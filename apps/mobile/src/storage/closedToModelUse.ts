import type { SqlExecutor, SqlValue } from '@orot/storage';
import { researchInvalid } from './savedReportDisplayAccess';
import { usedPeriodRecordChanged } from './periodRecordMarks';
import { reportSourceEdited } from './savedReportSourceEdits';
import {
  researchKey,
  researchNode,
  savedResultLine,
  summaryId,
  summaryNode,
} from './savedResultLine';

type SavedResultKind =
  'generated_conversation' | 'generated_summary' | 'generated_research';

/** The marks of an answer itself other than a receipt. */
const answerWithdrawn = (id: string) =>
  `(${[
    `EXISTS (SELECT 1 FROM conversation_deleted_artifacts m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_invalid_parents m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_artifact_withdrawn_sources m WHERE m.artifact_id = ${id})`,
  ].join(' OR ')})`;

/** The marks of an answer itself: it was deleted or closed, or a source it
 * cites was edited or deleted. A receipt keeps the text on display only. */
export const answerMarkedClosed = (id: string) =>
  `(${answerWithdrawn(id)} OR ${reportSourceEdited('generated_conversation', id)})`;

/** A source of the answer's request was removed, or a record that it used in a
 * cited health period was edited or deleted. */
const answerSourceGone = (id: string) =>
  `(EXISTS (SELECT 1 FROM conversation_request_sources x
      JOIN conversation_request_removed_sources m ON m.id = x.source_id WHERE x.request_id = ${id})
    OR ${usedPeriodRecordChanged('generated_conversation', id)})`;

/** The result was removed: nothing may be built on it any more. The second
 * table also stops the memory saved from a result that was only edited. With
 * `editsApart` that also holds for an answer with a receipt. */
const removedResult = (kind: SavedResultKind, id: string, editsApart = false) =>
  `EXISTS (SELECT 1 FROM source_deletion_tombstones m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})
      OR EXISTS (SELECT 1 FROM agent_memory_removed_sources m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})${
          kind === 'generated_conversation' && !editsApart
            ? ''
            : ` AND NOT ${reportSourceEdited(kind, id)}`
        }`;

/** SQL condition: the result in the row `l` of the line is closed itself. */
const markedClosed = (research: boolean, editsApart = false) => `CASE
      WHEN l.id GLOB '${summaryNode}*' THEN r.id IS NULL
        OR ${removedResult('generated_summary', 'r.id')}
        OR ${usedPeriodRecordChanged('generated_summary', 'r.id')}
        OR (NOT ${reportSourceEdited('generated_summary', 'r.id')} AND EXISTS (
          SELECT 1 FROM conversation_invalid_summaries m WHERE m.id = r.id))
      WHEN l.id GLOB '${researchNode}*' THEN ${
        research
          ? `(SELECT ${researchInvalid}
            OR ${removedResult('generated_research', "'research-' || r.id")}
            OR ${usedPeriodRecordChanged('generated_research', "'research-' || r.id")}
          FROM (SELECT 1) LEFT JOIN research_artifacts r ON r.id = ${researchKey})`
          : '1'
      }
      ELSE ${(editsApart ? answerWithdrawn : answerMarkedClosed)('l.id')} OR ${answerSourceGone('l.id')} END`;

/** SQL condition: nothing may be built on this answer any more. It is missing
 * or deleted, or its conversation is hidden or removed. */
const barredAnswer = (
  editsApart = false,
) => `(NOT (l.id GLOB '${summaryNode}*' OR l.id GLOB '${researchNode}*')
      AND (a.id IS NULL OR s.hidden <> 0
        OR EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id)
        OR ${removedResult('generated_conversation', 'l.id', editsApart)}))`;

/** The same rule with every receipt told apart from the other reasons. A
 * receipt alone does not say whether a Daily Summary was only made again. */
export const closedApartFromEdits = (research: boolean) => ({
  closed: `${markedClosed(research, true)} OR ${barredAnswer(true)}`,
  edited: `CASE
      WHEN l.id GLOB '${summaryNode}*' THEN ${reportSourceEdited('generated_summary', summaryId)}
      WHEN l.id GLOB '${researchNode}*' THEN ${reportSourceEdited('generated_research', `substr(l.id, ${researchNode.length + 1})`)}
      ELSE ${reportSourceEdited('generated_conversation', 'l.id')} END`,
});

/**
 * The one rule for what a model may read of saved answers (#4624): an answer
 * is closed when it, one of its sources or any result it was built on is
 * closed, or an answer it was built on is in a hidden or removed conversation.
 * The line of what it was built on also runs through saved summaries and
 * research. A health period counts as edited when a record that was used in it
 * is edited to another value or deleted (see setupPeriodRecordMarks).
 * Display asks less (see suppressExplicitlyRemovedHistory), so an answer can
 * stay on the screen and still be closed here.
 *
 * Returns the closed ones among the results of one kind that `roots` selects,
 * and what they were built on. It reads removal metadata only. One long
 * conversation links every answer to all answers before it, so each link is
 * followed once, and again only when something is closed: every check is made
 * per result, never per link. One statement for all of it would repeat the
 * line in its plan so often that preparing it costs more than running it.
 * CROSS JOIN and MATERIALIZED keep SQLite from indexing every stored link.
 */
export async function readClosedIn(
  sql: SqlExecutor,
  roots: string,
  bindings: SqlValue[],
  kind: SavedResultKind = 'generated_conversation',
): Promise<string[]> {
  const results = await savedResultLine(sql);
  const node = kind === 'generated_conversation' ? '' : `${kind}:`;
  const { line, found } = await results.check(
    `SELECT '${node}' || root.id FROM (SELECT NULL AS id WHERE 0 UNION ALL ${roots}) root`,
    bindings,
    { marked: markedClosed(results.research), barred: barredAnswer() },
  );
  const shut = [...found.marked, ...found.barred];
  if (!shut.length) return [];
  // Most results name a closed one directly: they need no walk along the line.
  const direct = await results.naming(line, shut);
  const closed = new Set([...found.marked, ...direct]);
  const rest = line.filter(id => !closed.has(id));
  if (rest.length)
    for (const id of await results.builtOn(rest, [...closed])) closed.add(id);
  return [...closed].flatMap(id =>
    (
      node
        ? id.startsWith(node)
        : !id.startsWith(summaryNode) && !id.startsWith(researchNode)
    )
      ? [id.slice(node.length)]
      : [],
  );
}

/** Which of these saved results of one kind no model may read. */
export async function readClosedToModelUse(
  sql: SqlExecutor,
  ids: readonly string[],
  kind?: SavedResultKind,
): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set();
  const closed = new Set(
    await readClosedIn(
      sql,
      'SELECT value FROM json_each(?)',
      [JSON.stringify(ids)],
      kind,
    ),
  );
  return new Set(ids.filter(id => closed.has(id)));
}
