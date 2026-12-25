import type { SqlExecutor, SqlValue } from '@orot/storage';
import {
  researchInvalid,
  researchTablesAvailable,
} from './savedReportDisplayAccess';
import { usedPeriodRecordChanged } from './periodRecordMarks';
import { reportSourceEdited } from './savedReportSourceEdits';
import {
  barredVoiceCall,
  voiceCallLinks,
  voiceCallPartSql,
  voiceDeliveryNode,
} from './voiceCallLineage';

type SavedResultKind =
  'generated_conversation' | 'generated_summary' | 'generated_research';

/** A result in the line below: an answer or a part of a voice call by its ID,
 * a saved summary or research with its kind in front, and a result that a call
 * received by the ID of its delivery. */
const summaryNode = 'generated_summary:';
const researchNode = 'generated_research:';
const linked = `CASE e.record_kind WHEN 'generated_conversation' THEN e.record_id
        ELSE e.record_kind || ':' || e.record_id END`;
const kinds =
  "('generated_conversation', 'generated_summary', 'generated_research')";
const summaryId = `substr(l.id, ${summaryNode.length + 1})`;
const researchKey = `CAST(substr(l.id, ${`${researchNode}research-`.length + 1}) AS INTEGER)`;

/** Each stored link from a result to one that it cites or was built on. The
 * links between answers are by far the most, so they stay on their own. */
const links = (research: boolean) => [
  {
    to: 'e.record_id',
    from: `line l CROSS JOIN conversation_artifact_sources e
        ON e.artifact_id = l.id AND e.record_kind = 'generated_conversation'`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN conversation_artifact_sources e
        ON e.artifact_id = l.id AND e.record_kind IN ('generated_summary', 'generated_research')`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN symptom_summary_sources e
        ON l.id GLOB '${summaryNode}*' AND e.summary_id = ${summaryId} AND e.record_kind IN ${kinds}`,
  },
  ...(research
    ? [
        {
          to: linked,
          from: `line l CROSS JOIN research_artifact_sources e
        ON l.id GLOB '${researchNode}*' AND e.artifact_id = ${researchKey} AND e.record_kind IN ${kinds}`,
        },
      ]
    : []),
  ...voiceCallLinks(linked, kinds),
];

/** The marks of an answer itself: it was deleted or closed, or a source it
 * cites was edited or deleted. A receipt keeps the text on display only. */
export const answerMarkedClosed = (id: string) =>
  `(${[
    `EXISTS (SELECT 1 FROM conversation_deleted_artifacts m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_invalid_parents m WHERE m.id = ${id})`,
    `EXISTS (SELECT 1 FROM conversation_artifact_withdrawn_sources m WHERE m.artifact_id = ${id})`,
    reportSourceEdited('generated_conversation', id),
  ].join(' OR ')})`;

/** A source of the answer's request was removed, or a record that it used in a
 * cited health period was edited or deleted. */
const answerSourceGone = (id: string) =>
  `(EXISTS (SELECT 1 FROM conversation_request_sources x
      JOIN conversation_request_removed_sources m ON m.id = x.source_id WHERE x.request_id = ${id})
    OR ${usedPeriodRecordChanged('generated_conversation', id)})`;

/** The result was removed: nothing may be built on it any more. The second
 * table also stops the memory saved from a result that was only edited. */
const removedResult = (kind: SavedResultKind, id: string) =>
  `EXISTS (SELECT 1 FROM source_deletion_tombstones m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})
      OR EXISTS (SELECT 1 FROM agent_memory_removed_sources m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})${
          kind === 'generated_conversation'
            ? ''
            : ` AND NOT ${reportSourceEdited(kind, id)}`
        }`;

/** What a voice call received names a summary or research that was closed after
 * an edit. An answer gets a receipt of its own from that edit, a delivery has
 * none, so the receipt of the cited result is read here. */
const deliveredResultEdited = `EXISTS (SELECT 1 FROM conversation_voice_delivery_sources e
        WHERE e.artifact_id = l.id AND (${(
          ['generated_summary', 'generated_research'] as const
        )
          .map(
            kind =>
              `(e.record_kind = '${kind}' AND ${reportSourceEdited(kind, 'e.record_id', true)})`,
          )
          .join(' OR ')}))`;

/** SQL condition: the result in the row `l` of the line is closed itself. */
const markedClosed = (research: boolean) => `CASE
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
      WHEN l.id GLOB '${voiceDeliveryNode}*' THEN ${usedPeriodRecordChanged('voice_delivery', 'l.id')} OR ${deliveredResultEdited}
      ELSE ${answerMarkedClosed('l.id')} OR ${answerSourceGone('l.id')} END`;

/** SQL condition: nothing may be built on this answer or call any more. It is
 * missing or deleted, or its conversation is hidden or removed. */
const barredAnswer = `CASE
      WHEN l.id GLOB '${summaryNode}*' OR l.id GLOB '${researchNode}*' OR l.id GLOB '${voiceDeliveryNode}*' THEN 0
      WHEN ${voiceCallPartSql('l.id')} THEN ${barredVoiceCall('l.id')}
      ELSE a.id IS NULL OR s.hidden <> 0
        OR EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id)
        OR ${removedResult('generated_conversation', 'l.id')} END`;

const list = (value: unknown) => JSON.parse(String(value)) as string[];

/**
 * The one rule for what a model may read of saved answers (#4624): an answer
 * is closed when it, one of its sources or any result it was built on is
 * closed, or an answer it was built on is in a hidden or removed conversation.
 * The line of what it was built on also runs through saved summaries and
 * research. A health period counts as edited when a record that was used in it
 * is edited to another value or deleted (see setupPeriodRecordMarks). An answer
 * built on a voice call follows what the call had received up to that part.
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
  // Without a research catalog, every cited research result is gone.
  const research = await researchTablesAvailable(sql);
  const arms = links(research);
  const node = kind === 'generated_conversation' ? '' : `${kind}:`;
  // A leading SELECT keeps each statement a read for the protected read epoch.
  const read = async (query: string, values: SqlValue[]) =>
    (await sql.execute(`SELECT * FROM (WITH RECURSIVE ${query})`, values))
      .rows[0]!;
  const found = await read(
    `line(id) AS (
      SELECT '${node}' || root.id FROM (SELECT NULL AS id WHERE 0 UNION ALL ${roots}) root
      UNION ${arms.map(({ to, from }) => `SELECT ${to} FROM ${from}`).join('\n      UNION ')}
    ), checked AS MATERIALIZED (
      SELECT l.id, ${markedClosed(research)} AS marked, ${barredAnswer} AS barred
      FROM line l LEFT JOIN conversation_artifacts a ON a.id = l.id
      LEFT JOIN conversation_artifact_sessions s ON s.id = a.session_id
      LEFT JOIN symptom_summary_runs r ON r.id = ${summaryId}
    ) SELECT json_group_array(id) AS line,
      json_group_array(id) FILTER (WHERE marked) AS marked,
      json_group_array(id) FILTER (WHERE barred) AS barred FROM checked`,
    bindings,
  );
  const line = list(found.line);
  const marked = list(found.marked);
  const shut = [...marked, ...list(found.barred)];
  if (!shut.length) return [];
  // Most results name a closed one directly: they need no walk along the line.
  const { ids: direct } = await read(
    `line(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
    shut(id) AS MATERIALIZED (SELECT value FROM json_each(?2))
    SELECT json_group_array(id) AS ids FROM (
      ${arms.map(({ to, from }) => `SELECT l.id FROM ${from} WHERE ${to} IN (SELECT id FROM shut)`).join('\n      UNION ')})`,
    [found.line as string, JSON.stringify(shut)],
  );
  const closed = new Set([...marked, ...list(direct)]);
  const rest = line.filter(id => !closed.has(id));
  if (rest.length) {
    const { ids } = await read(
      `line(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
      built(id, parent) AS MATERIALIZED (
        ${arms.map(({ to, from }) => `SELECT l.id, ${to} FROM ${from}`).join('\n        UNION ALL ')}
      ), reached(id) AS (
        SELECT value FROM json_each(?2)
        UNION SELECT b.id FROM reached c JOIN built b ON b.parent = c.id
      ) SELECT json_group_array(id) AS ids FROM reached`,
      [JSON.stringify(rest), JSON.stringify([...closed])],
    );
    for (const id of list(ids)) closed.add(id);
  }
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
