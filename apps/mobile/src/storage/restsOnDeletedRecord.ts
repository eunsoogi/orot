import type { VisitQuestion } from '@orot/domain';
import {
  everyRecordMarkedDeleted,
  listAbsentSourceIds,
  recordMarkedDeleted,
  type SqlExecutor,
} from '@orot/storage';
import {
  hasPeriodRecordMarks,
  usedPeriodRecordDeleted,
} from './periodRecordOwners';
import { savedMemorySources } from './savedMemorySources';
import { citedRecordGone } from './savedReportSourceEdits';
import {
  memoryId,
  memoryNode,
  researchKey,
  researchNode,
  savedResultLine,
  summaryId,
  summaryNode,
} from './savedResultLine';
import { listSourcesOutOfUse, sourcesOf } from './sourcesOutOfUse';
import { voiceCallPartSql, voiceDeliveryNode } from './voiceCallLineage';

const resultId = /^generated-artifact:(generated_\w+):(.+)$/u;

/** Of these source IDs, whether one was deleted, or is marked as deleted while
 * its row is still there. A question over an Apple Health record can name only
 * the outside sample, so the record that names it counts as well. An ID that is
 * not of a record can name something else, so it is judged by what it names. An
 * edit removes no row, and a replaced version keeps its own. */
export async function namesDeletedRecord(
  sql: SqlExecutor,
  ids: readonly string[],
) {
  const named = [...new Set(ids)].filter(
    id => !resultId.test(id) && !id.startsWith('health-period-version-'),
  );
  if (!named.length) return false;
  const gone = await listAbsentSourceIds(sql, named, { unmarked: true });
  return gone.length > 0 && (await listSourcesOutOfUse(sql, gone)).length > 0;
}

/** The app's setup makes the catalog of saved answers, which holds the links of
 * all saved results, and the marks. Before it no result was ever stored here. */
const savedResultsLinked = async (sql: SqlExecutor) =>
  (await hasPeriodRecordMarks(sql)) &&
  (
    await sql.execute(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_artifacts'",
    )
  ).rows.length > 0;

/** SQL condition: the result in the row `l` of the line is gone, or a record
 * that it used in a cited health period was deleted. */
const resultDeleted = (research: boolean) => `CASE
      WHEN l.id GLOB '${memoryNode}*' THEN ${usedPeriodRecordDeleted('reviewed_memory', memoryId)}
      WHEN l.id GLOB '${summaryNode}*' THEN r.id IS NULL OR ${usedPeriodRecordDeleted('generated_summary', 'r.id')}
      WHEN l.id GLOB '${researchNode}*' THEN ${
        research
          ? `NOT EXISTS (SELECT 1 FROM research_artifacts kept WHERE kept.id = ${researchKey})
        OR ${usedPeriodRecordDeleted('generated_research', `'research-' || ${researchKey}`)}`
          : '1'
      }
      WHEN l.id GLOB '${voiceDeliveryNode}*' THEN ${usedPeriodRecordDeleted('voice_delivery', 'l.id')}
      WHEN ${voiceCallPartSql('l.id')} THEN 0
      ELSE a.id IS NULL OR ${usedPeriodRecordDeleted('generated_conversation', 'l.id')} END`;

/** What each result of a line cites that is not a result itself. */
const citedRecords = ({
  research,
  memories,
}: Readonly<{ research: boolean; memories: boolean }>) =>
  [
    `SELECT e.record_kind, e.record_id FROM line l JOIN conversation_artifact_sources e ON e.artifact_id = l.id`,
    `SELECT e.record_kind, e.record_id FROM line l JOIN conversation_voice_delivery_sources e ON e.artifact_id = l.id`,
    `SELECT e.record_kind, e.record_id FROM line l JOIN symptom_summary_sources e ON e.summary_id = ${summaryId} WHERE l.id GLOB '${summaryNode}*'`,
    ...(research
      ? [
          `SELECT e.record_kind, e.record_id FROM line l JOIN research_artifact_sources e ON e.artifact_id = ${researchKey} WHERE l.id GLOB '${researchNode}*'`,
        ]
      : []),
    ...(memories
      ? [
          `SELECT e.record_kind, e.record_id FROM line l JOIN ${savedMemorySources} e ON e.memory_id = ${memoryId} WHERE l.id GLOB '${memoryNode}*'`,
        ]
      : []),
  ].join('\n      UNION ');

/** A mark on a memory also follows an edit, so only its row and its own
 * deletion count. The other IDs of a source are of a record that is cited too. */
const recordDeleted = `CASE
      WHEN built.record_kind IN ('identity', 'source_identity') THEN ${everyRecordMarkedDeleted('built.record_id')}
      WHEN built.record_kind = 'reviewed_memory' THEN ${citedRecordGone}
      ELSE ${citedRecordGone} OR ${recordMarkedDeleted('built.record_id', 'built.record_kind')} END`;

/** Whether one of these saved results, or any result that it was built on, used
 * a record that was deleted: it is gone, or marked as deleted while the deletion
 * is not finished. An edited record does not count. A result in between that is
 * gone counts too, because nothing tells any more what it used. */
export async function resultsRestOnDeletedRecord(
  sql: SqlExecutor,
  sources: readonly Readonly<{ kind: string; id: string }>[] | undefined,
): Promise<boolean> {
  if (!sources?.length || !(await savedResultsLinked(sql))) return false;
  const results = await savedResultLine(sql);
  const { line, found } = await results.check(
    'SELECT value FROM json_each(?)',
    [
      JSON.stringify(
        sources.map(({ kind, id }) =>
          kind === 'generated_conversation' ? id : `${kind}:${id}`,
        ),
      ),
    ],
    { deleted: resultDeleted(results.research) },
  );
  if (found.deleted.length) return true;
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH line(id) AS MATERIALIZED (SELECT value FROM json_each(?)),
      built AS MATERIALIZED (${citedRecords(results)})
      SELECT NULL AS id WHERE EXISTS (SELECT 1 FROM built WHERE ${recordDeleted})
      UNION ALL SELECT built.record_id FROM built WHERE built.record_kind IN ('', 'meal_record'))`,
    [JSON.stringify(line)],
  );
  return (
    rows.some(row => row.id === null) ||
    namesDeletedRecord(
      sql,
      rows.map(row => String(row.id)),
    )
  );
}

/** Which of these saved results rest on a deleted record. While none does, which
 * is nearly always, this is one check for all of them. */
export async function listResultsOnDeletedRecord(
  sql: SqlExecutor,
  kind: string,
  ids: readonly string[],
) {
  const found = new Set<string>();
  const results = ids.map(id => ({ kind, id }));
  if (await resultsRestOnDeletedRecord(sql, results))
    for (const result of results)
      if (await resultsRestOnDeletedRecord(sql, [result])) found.add(result.id);
  return found;
}

/** The one rule for a saved visit question that rests on a deleted record,
 * directly or through any saved result (#4723): no model, tool or search reads
 * it, while the deletion is stopped and after it finished. The screen shows the
 * question as before. An edit of a record is not part of this rule. The readers
 * also ask visitRecordOutlivedSource, which knows the question by its own row. */
export async function questionRestsOnDeletedRecord(
  sql: SqlExecutor,
  question: VisitQuestion,
): Promise<boolean> {
  return (
    ((question.healthContextSources?.length ?? 0) > 0 &&
      (await periodLostRecord(sql, question.id))) ||
    (await namesDeletedRecord(
      sql,
      // The visit itself is not evidence, and the results are judged below.
      sourcesOf(question).filter(
        id =>
          id !== question.appointmentId &&
          !question.generatedArtifactSources?.some(source => source.id === id),
      ),
    )) ||
    (await resultsRestOnDeletedRecord(sql, [
      ...(question.generatedArtifactSources ?? []),
      ...resultsNamedIn(question.provenance.sourceRecordIds),
    ]))
  );
}

/** A cited memory brings the IDs of its own sources, also of saved results. */
const resultsNamedIn = (ids: readonly string[]) =>
  ids.flatMap(id => {
    const [, kind, key] = resultId.exec(id) ?? [];
    return kind && key ? [{ kind, id: key }] : [];
  });

const periodLostRecord = async (sql: SqlExecutor, id: string) =>
  (await hasPeriodRecordMarks(sql)) &&
  (
    await sql.execute(
      `SELECT 1 WHERE ${usedPeriodRecordDeleted('visit_question', '?1')}`,
      [id],
    )
  ).rows.length > 0;
