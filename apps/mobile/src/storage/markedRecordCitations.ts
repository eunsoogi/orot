import type { SqlExecutor } from '@orot/storage';
import { chatAnswer } from './conversationSourceWithdrawals';
import {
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
import { voiceDeliveryNode } from './voiceCallLineage';
import { isVoiceCallPromptId } from './voiceCallPromptTurns';

type ResultLine = Awaited<ReturnType<typeof savedResultLine>>;
type Catalogs = Pick<ResultLine, 'research'>;

/** The stored citations of the result in the row `l`. A saved memory gets a mark
 * of its own from the first step on (see savedMemoryChanges). */
const citations = ({ research }: Catalogs) => [
  'conversation_artifact_sources e WHERE e.artifact_id = l.id',
  'conversation_voice_delivery_sources e WHERE e.artifact_id = l.id',
  `symptom_summary_sources e WHERE l.id GLOB '${summaryNode}*' AND e.summary_id = ${summaryId}`,
  ...(research
    ? [
        `research_artifact_sources e WHERE l.id GLOB '${researchNode}*' AND e.artifact_id = ${researchKey}`,
      ]
    : []),
];

/** Saved results have marks of their own, and a mark on a memory also follows
 * an edit, so savedResultLine and its checks decide about those. The two ranges
 * let SQLite step over the links between answers, which are by far the most. */
const recordRanges = [
  "e.record_kind < 'generated_'",
  "e.record_kind > 'generated_~'",
];
const marked = `CASE
      WHEN cited.record_kind IN ('', 'identity', 'source_identity') THEN ${everyRecordMarkedDeleted('cited.record_id')}
      WHEN cited.record_kind = 'visit_meal_record' THEN ${recordMarkedDeleted('cited.record_id', "'meal_record'")}
      WHEN cited.record_kind = 'visit_conversation_photo' THEN ${recordMarkedDeleted('cited.record_id', "'conversation_photo'")}
      ELSE ${recordMarkedDeleted('cited.record_id', 'cited.record_kind')} END`;

/** SQL condition: the result in the row `l` of the line cites a record that is
 * marked as deleted. The mark comes first and the row goes later, and a deletion
 * can stop in between: nothing else says then that the record is gone. With an
 * aggregate SQLite prepares the long check of the mark once and not per table. */
export const citesMarkedRecord = (catalogs: Catalogs) =>
  `coalesce((SELECT max(${marked}) FROM (${citations(catalogs)
    .flatMap(from =>
      recordRanges.map(
        range =>
          `SELECT e.record_kind, e.record_id FROM ${from} AND ${range} AND e.record_kind <> 'reviewed_memory'`,
      ),
    )
    .join(' UNION ALL ')}) cited), 0)`;

const isReport = (id: string) =>
  id.startsWith(summaryNode) || id.startsWith(researchNode);
const isAnswer = (id: string) =>
  !isReport(id) &&
  !id.startsWith(memoryNode) &&
  !id.startsWith(voiceDeliveryNode) &&
  !isVoiceCallPromptId(id);

/**
 * What a finished deletion writes about the answers of `line`, told before it
 * has written it. `citing` are the results that cite a marked record. The same
 * rule as in retainCitingReports: a chat answer that cites the record withdraws
 * the citation, so an answer built only on chat answers gets no mark. A report,
 * and all that was built on one, gets a closed receipt.
 */
export async function answersAfterDeletion(
  sql: SqlExecutor,
  results: ResultLine,
  line: readonly string[],
  citing: readonly string[],
) {
  // That rule follows neither a memory nor a voice call.
  const saved = line.filter(id => isReport(id) || isAnswer(id));
  const direct = citing.filter(id => isReport(id) || isAnswer(id));
  if (!direct.length) return { marked: [], closed: [] };
  const resting = await results.builtOn(saved, direct);
  const { rows } = await sql.execute(
    `SELECT value AS id FROM json_each(?) WHERE ${chatAnswer('value')}`,
    [JSON.stringify(resting.filter(isAnswer))],
  );
  const chat = new Set(rows.map(row => row.id));
  const reports = resting.filter(id => !chat.has(id));
  const closed = reports.length
    ? (await results.builtOn(saved, reports)).filter(isAnswer)
    : [];
  return {
    /** With a mark of their own, so the screen says that they are left out. */
    marked: [...new Set([...direct.filter(isAnswer), ...closed])],
    /** With a closed receipt, so no new answer is saved over them. */
    closed,
  };
}
