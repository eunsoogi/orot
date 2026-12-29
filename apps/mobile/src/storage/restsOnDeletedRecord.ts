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

/** Of these source IDs, the ones that were deleted, or are marked as deleted while
 * their row is still there. A question over an Apple Health record can name only
 * the outside sample, so the record that names it counts as well. An ID that is
 * not of a record can name something else, so it is judged by what it names. An
 * edit removes no row, and a replaced version keeps its own. */
async function listDeletedRecords(
  sql: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  const named = [...new Set(ids)].filter(
    id => !resultId.test(id) && !id.startsWith('health-period-version-'),
  );
  if (!named.length) return new Set();
  const gone = await listAbsentSourceIds(sql, named, { unmarked: true });
  return new Set(gone.length ? await listSourcesOutOfUse(sql, gone) : []);
}

export const namesDeletedRecord = async (
  sql: SqlExecutor,
  ids: readonly string[],
) => (await listDeletedRecords(sql, ids)).size > 0;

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

/** What each result of a line cites that is not a result itself. With
 * `perResult` each row also names the result in `node`. */
const citedRecords = (
  { research, memories }: Readonly<{ research: boolean; memories: boolean }>,
  perResult = false,
) => {
  const cited = `SELECT ${perResult ? 'l.id AS node, ' : ''}e.record_kind, e.record_id FROM line l JOIN`;
  return [
    `${cited} conversation_artifact_sources e ON e.artifact_id = l.id`,
    `${cited} conversation_voice_delivery_sources e ON e.artifact_id = l.id`,
    `${cited} symptom_summary_sources e ON e.summary_id = ${summaryId} WHERE l.id GLOB '${summaryNode}*'`,
    ...(research
      ? [
          `${cited} research_artifact_sources e ON e.artifact_id = ${researchKey} WHERE l.id GLOB '${researchNode}*'`,
        ]
      : []),
    ...(memories
      ? [
          `${cited} ${savedMemorySources} e ON e.memory_id = ${memoryId} WHERE l.id GLOB '${memoryNode}*'`,
        ]
      : []),
  ].join('\n      UNION ');
};

/** These citations do not say what kind of record they name. */
const namedOnly = "built.record_kind IN ('', 'meal_record')";

/** A mark on a memory also follows an edit, so only its row and its own
 * deletion count. The other IDs of a source are of a record that is cited too. */
const recordDeleted = `CASE
      WHEN built.record_kind IN ('identity', 'source_identity') THEN ${everyRecordMarkedDeleted('built.record_id')}
      WHEN built.record_kind = 'reviewed_memory' THEN ${citedRecordGone}
      ELSE ${citedRecordGone} OR ${recordMarkedDeleted('built.record_id', 'built.record_kind')} END`;

type SavedResult = Readonly<{ kind: string; id: string }>;
/** The ID of a result in the line of saved results. */
const resultNode = ({ kind, id }: SavedResult) =>
  kind === 'generated_conversation' ? id : `${kind}:${id}`;

/** Whether one of these saved results, or any result that it was built on, used
 * a record that was deleted: it is gone, or marked as deleted while the deletion
 * is not finished. An edited record does not count. A result in between that is
 * gone counts too, because nothing tells any more what it used. */
export const resultsRestOnDeletedRecord = async (
  sql: SqlExecutor,
  sources: readonly SavedResult[] | undefined,
): Promise<boolean> =>
  (await listSavedResultsOnDeletedRecord(sql, sources ?? [])).size > 0;

/** Which of these saved results that is true for. */
export async function listSavedResultsOnDeletedRecord<T extends SavedResult>(
  sql: SqlExecutor,
  results: readonly T[],
): Promise<ReadonlySet<T>> {
  const found = await nodesOnDeletedRecord(sql, results.map(resultNode));
  return new Set(results.filter(result => found.has(resultNode(result))));
}

/** Which of these results that is true for, by their ID in the line. While it is true for none, which is
 * nearly always, the checks run once for all of them and none runs per result.
 * Otherwise two more reads tell which results are concerned. */
async function nodesOnDeletedRecord(
  sql: SqlExecutor,
  nodes: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!nodes.length || !(await savedResultsLinked(sql))) return new Set();
  const results = await savedResultLine(sql);
  const { line, found } = await results.check(
    'SELECT value FROM json_each(?)',
    [JSON.stringify(nodes)],
    { deleted: resultDeleted(results.research) },
  );
  const { rows } = await sql.execute(
    `SELECT * FROM (WITH line(id) AS MATERIALIZED (SELECT value FROM json_each(?)),
      built AS MATERIALIZED (${citedRecords(results)})
      SELECT NULL AS id WHERE EXISTS (SELECT 1 FROM built WHERE ${recordDeleted})
      UNION ALL SELECT built.record_id FROM built WHERE ${namedOnly})`,
    [JSON.stringify(line)],
  );
  const known = rows.some(row => row.id === null);
  const named = await listDeletedRecords(
    sql,
    rows.flatMap(row => (row.id === null ? [] : [String(row.id)])),
  );
  if (!found.deleted.length && !known && !named.size) return new Set();
  const { rows: citing } = await sql.execute(
    `SELECT * FROM (WITH line(id) AS MATERIALIZED (SELECT value FROM json_each(?1)),
      built AS MATERIALIZED (${citedRecords(results, true)})
      SELECT DISTINCT node FROM built WHERE ${recordDeleted}
        OR ${namedOnly} AND built.record_id IN (SELECT value FROM json_each(?2)))`,
    [JSON.stringify(line), JSON.stringify([...named])],
  );
  const reached = new Set(
    await results.builtOn(line, [
      ...found.deleted,
      ...citing.map(row => String(row.node)),
    ]),
  );
  return new Set(nodes.filter(node => reached.has(node)));
}

/** Which of these saved visit questions rest on a deleted record, directly or
 * through any saved result. This is the one rule for it (#4723): no model, tool
 * or search reads such a question, while the deletion is stopped and after it
 * finished. The screen shows it as before. An edit of a record is not part of this rule. The readers
 * also ask visitRecordOutlivedSource, which knows the question by its own row. */
export async function listQuestionsOnDeletedRecord(
  sql: SqlExecutor,
  questions: readonly VisitQuestion[],
): Promise<ReadonlySet<string>> {
  const lost = await periodsLostRecord(
    sql,
    questions.flatMap(question =>
      question.healthContextSources?.length ? [question.id] : [],
    ),
  );
  const cited = questions
    .filter(question => !lost.has(question.id))
    .map(question => ({
      id: question.id,
      // The visit itself is not evidence, and the results are judged below.
      records: sourcesOf(question).filter(
        id =>
          id !== question.appointmentId &&
          !question.generatedArtifactSources?.some(source => source.id === id),
      ),
      results: [
        ...(question.generatedArtifactSources ?? []),
        ...resultsNamedIn(question.provenance.sourceRecordIds),
      ].map(resultNode),
    }));
  const records = await listDeletedRecords(
    sql,
    cited.flatMap(question => question.records),
  );
  const results = await nodesOnDeletedRecord(sql, [
    ...new Set(cited.flatMap(question => question.results)),
  ]);
  return new Set([
    ...lost,
    ...cited.flatMap(question =>
      question.records.some(id => records.has(id)) ||
      question.results.some(node => results.has(node))
        ? [question.id]
        : [],
    ),
  ]);
}

/** A cited memory brings the IDs of its own sources, also of saved results. */
const resultsNamedIn = (ids: readonly string[]) =>
  ids.flatMap(id => {
    const [, kind, key] = resultId.exec(id) ?? [];
    return kind && key ? [{ kind, id: key }] : [];
  });

async function periodsLostRecord(sql: SqlExecutor, ids: readonly string[]) {
  if (!ids.length || !(await hasPeriodRecordMarks(sql)))
    return new Set<string>();
  const { rows } = await sql.execute(
    `SELECT wanted.value AS id FROM json_each(?) wanted
      WHERE ${usedPeriodRecordDeleted('visit_question', 'wanted.value')}`,
    [JSON.stringify(ids)],
  );
  return new Set(rows.map(row => String(row.id)));
}
