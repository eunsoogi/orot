import type { SqlExecutor, SqlValue } from '@orot/storage';
import { savedMemorySources } from './savedMemorySources';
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
  everyRecordMarkedDeleted,
  recordMarkedDeleted,
} from './typedDeletionMarkers';

type ResultLine = Awaited<ReturnType<typeof savedResultLine>>;

/** The stored citations of each result in the row `l`. */
const citations = ({ research, memories }: ResultLine) => [
  'conversation_artifact_sources e ON e.artifact_id = l.id',
  'conversation_voice_delivery_sources e ON e.artifact_id = l.id',
  `symptom_summary_sources e ON l.id GLOB '${summaryNode}*' AND e.summary_id = ${summaryId}`,
  ...(research
    ? [
        `research_artifact_sources e ON l.id GLOB '${researchNode}*' AND e.artifact_id = ${researchKey}`,
      ]
    : []),
  ...(memories
    ? [
        `${savedMemorySources} e ON l.id GLOB '${memoryNode}*' AND e.memory_id = ${memoryId}`,
      ]
    : []),
];

/** Saved results have marks of their own, and a mark on a memory also follows
 * an edit, so savedResultLine and its checks decide about those. */
const marked = `CASE
      WHEN e.record_kind IN ('generated_conversation', 'generated_summary', 'generated_research', 'reviewed_memory') THEN 0
      WHEN e.record_kind IN ('', 'identity', 'source_identity') THEN ${everyRecordMarkedDeleted('e.record_id')}
      ELSE ${recordMarkedDeleted('e.record_id', 'e.record_kind')} END`;

/** The results of `line` that cite a record which is marked as deleted. The mark
 * comes first and the row goes later, and a deletion can stop in between. */
export async function citingMarkedRecord(
  sql: SqlExecutor,
  results: ResultLine,
  line: readonly string[],
): Promise<string[]> {
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH line(id) AS MATERIALIZED (SELECT value FROM json_each(?))
      ${citations(results)
        .map(
          from => `SELECT l.id FROM line l CROSS JOIN ${from} WHERE ${marked}`,
        )
        .join('\n      UNION ')})`,
    [JSON.stringify(line)],
  );
  return rows.map(row => String(row.id));
}

/** The results that `roots` selects and what they were built on, as far as they
 * rest on a record that is marked as deleted, at any distance. */
export async function readRestingOnMarked(
  sql: SqlExecutor,
  roots: string,
  bindings: SqlValue[],
): Promise<string[]> {
  const results = await savedResultLine(sql);
  const { line } = await results.check(roots, bindings, { none: '0' });
  const direct = await citingMarkedRecord(sql, results, line);
  return direct.length ? results.builtOn(line, direct) : [];
}
