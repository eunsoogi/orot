import type { SqlExecutor, SqlValue } from '@orot/storage';
import { researchInvalid } from './savedReportDisplayAccess';
import {
  answersAfterDeletion,
  citesMarkedRecord,
} from './markedRecordCitations';
import {
  usedPeriodRecordClosed,
  usedPeriodRecordDeleted,
} from './periodRecordOwners';
import { savedMemoryChanges, savedMemorySources } from './savedMemorySources';
import { answerRewritten } from './rewrittenAnswer';
import {
  overEarlierQuestions,
  reportSourceEdited,
  SAVED_REPORT_SOURCE_EDITS,
} from './savedReportSourceEdits';
import {
  memoryId,
  memoryNode,
  researchKey,
  researchNode,
  savedResultLine,
  summaryId,
  summaryNode,
} from './savedResultLine';
import {
  barredVoiceCall,
  voiceCallPartSql,
  voiceDeliveryNode,
} from './voiceCallLineage';

type SavedResultKind =
  'generated_conversation' | 'generated_summary' | 'generated_research';

/** The marks of an answer itself other than a receipt. */
const answerWithdrawn = (id: string) =>
  `(${[
    `EXISTS (SELECT 1 FROM conversation_deleted_artifacts m WHERE m.id = ${id})`,
    answerRewritten(id),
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
    OR ${usedPeriodRecordClosed('generated_conversation', id)})`;

/** The result was removed: nothing may be built on it any more. The second
 * table also stops the memory saved from a result that was only edited. With
 * `editsApart` that also holds for an answer with a receipt. */
export const removedResult = (
  kind: SavedResultKind,
  id: string,
  editsApart = false,
) =>
  `EXISTS (SELECT 1 FROM source_deletion_tombstones m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})
      OR EXISTS (SELECT 1 FROM agent_memory_removed_sources m
        WHERE m.source_id = 'generated-artifact:${kind}:' || ${id})${
          kind === 'generated_conversation' && !editsApart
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

/** A summary or research that this memory was saved from stays on display only,
 * because its source changed. An answer has a receipt that closes it itself. A
 * trigger on the receipts would run inside those that write them. */
const overOutdatedResult = (id: string) =>
  `EXISTS (SELECT 1 FROM ${savedMemorySources} e JOIN ${SAVED_REPORT_SOURCE_EDITS} receipt
        ON receipt.report_kind = e.record_kind AND receipt.report_id = e.record_id WHERE e.memory_id = ${id})`;

/** Which optional catalogs this database has. */
type Catalogs = Readonly<{ research: boolean; memories: boolean }>;

/** SQL condition: the result or memory in the row `l` is closed itself. */
const markedClosed = (
  { research, memories }: Catalogs,
  editsApart = false,
) => `CASE
      WHEN l.id GLOB '${memoryNode}*' THEN ${
        memories
          ? `(EXISTS (SELECT 1 FROM ${savedMemoryChanges} m WHERE m.memory_id = ${memoryId}) OR ${overOutdatedResult(memoryId)}
            OR ${usedPeriodRecordDeleted('reviewed_memory', memoryId)})`
          : '0'
      }
      WHEN l.id GLOB '${summaryNode}*' THEN r.id IS NULL
        OR ${removedResult('generated_summary', 'r.id')}
        OR ${usedPeriodRecordClosed('generated_summary', 'r.id')}
        OR ${overEarlierQuestions('generated_summary', 'r.id')}
        OR (NOT ${reportSourceEdited('generated_summary', 'r.id')} AND EXISTS (
          SELECT 1 FROM conversation_invalid_summaries m WHERE m.id = r.id))
      WHEN l.id GLOB '${researchNode}*' THEN ${
        research
          ? `(SELECT ${researchInvalid}
            OR ${removedResult('generated_research', "'research-' || r.id")}
            OR ${usedPeriodRecordClosed('generated_research', "'research-' || r.id")}
            OR ${overEarlierQuestions('generated_research', "'research-' || r.id")}
          FROM (SELECT 1) LEFT JOIN research_artifacts r ON r.id = ${researchKey})`
          : '1'
      }
      WHEN l.id GLOB '${voiceDeliveryNode}*' THEN ${usedPeriodRecordClosed('voice_delivery', 'l.id')}${
        editsApart ? '' : ` OR ${deliveredResultEdited}`
      }
      ELSE ${(editsApart ? answerWithdrawn : answerMarkedClosed)('l.id')} OR ${answerSourceGone('l.id')} END`;

/** SQL condition: nothing may be built on this answer or call any more. It is
 * missing or deleted, or its conversation is hidden or removed. */
const barredAnswer = (editsApart = false) => `CASE
      WHEN ${[summaryNode, researchNode, memoryNode, voiceDeliveryNode].map(node => `l.id GLOB '${node}*'`).join(' OR ')} THEN 0
      WHEN ${voiceCallPartSql('l.id')} THEN ${barredVoiceCall('l.id')}
      ELSE a.id IS NULL OR s.hidden <> 0
        OR EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = s.id)
        OR ${removedResult('generated_conversation', 'l.id', editsApart)} END`;

/** The same rule with every receipt told apart from the other reasons. A
 * receipt alone does not say whether a Daily Summary was only made again. A
 * delivery to a call has no receipt; the result that it names is in the line. */
export const closedApartFromEdits = (catalogs: Catalogs) => ({
  closed: `${markedClosed(catalogs, true)} OR ${barredAnswer(true)} OR ${citesMarkedRecord(catalogs)}`,
  edited: `CASE
      WHEN l.id GLOB '${summaryNode}*' THEN ${reportSourceEdited('generated_summary', summaryId)}
      WHEN l.id GLOB '${researchNode}*' THEN ${reportSourceEdited('generated_research', `substr(l.id, ${researchNode.length + 1})`)}
      ELSE ${reportSourceEdited('generated_conversation', 'l.id')} END`,
});

/**
 * The one rule for what a model may read of saved answers (#4624): an answer
 * is closed when it, one of its sources or any result it was built on is
 * closed, or an answer it was built on is in a hidden or removed conversation.
 * The line of what it was built on also runs through saved summaries,
 * research and memories. A memory over a closed result gets its own mark only at
 * the next read of the memories, so what cites it is found here. A health period counts as edited when a record that was used in it
 * is edited to another value or deleted (see setupPeriodRecordMarks). A record
 * counts as deleted from the first step of its deletion on (#4723). An answer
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
  ...args: Parameters<typeof readClosedLine>
): Promise<string[]> {
  return (await readClosedLine(...args)).closed;
}

/** The same for answers, with those that have a mark of their own, or get one
 * when a deletion that stopped after its first step is finished. */
export async function readClosedAnswers(
  sql: SqlExecutor,
  roots: string,
  bindings: SqlValue[],
) {
  const { results, line, citing, closed } = await readClosedLine(
    sql,
    roots,
    bindings,
  );
  const { marked } = await answersAfterDeletion(sql, results, line, citing);
  return { closed, marked };
}

async function readClosedLine(
  sql: SqlExecutor,
  roots: string,
  bindings: SqlValue[],
  kind: SavedResultKind = 'generated_conversation',
) {
  const results = await savedResultLine(sql);
  const node = kind === 'generated_conversation' ? '' : `${kind}:`;
  const { line, found } = await results.check(
    `SELECT '${node}' || root.id FROM (SELECT NULL AS id WHERE 0 UNION ALL ${roots}) root`,
    bindings,
    {
      marked: markedClosed(results),
      barred: barredAnswer(),
      citing: citesMarkedRecord(results),
    },
  );
  const { citing } = found;
  const marked = [...found.marked, ...citing];
  const shut = [...marked, ...found.barred];
  if (!shut.length) return { results, line, citing, closed: [] };
  // Most results name a closed one directly: they need no walk along the line.
  const direct = await results.naming(line, shut);
  const all = new Set([...marked, ...direct]);
  const rest = line.filter(id => !all.has(id));
  if (rest.length)
    for (const id of await results.builtOn(rest, [...all])) all.add(id);
  const closed = [...all].flatMap(id =>
    (
      node
        ? id.startsWith(node)
        : ![summaryNode, researchNode, memoryNode].some(other =>
            id.startsWith(other),
          )
    )
      ? [id.slice(node.length)]
      : [],
  );
  return { results, line, citing, closed };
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
