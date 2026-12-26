import type { SqlExecutor } from '@orot/storage';
import { inSummaryBasis } from './carriedSummaryCitations';
import { eraseCarriedSummaryStatements } from './carriedSummarySchema';
import {
  citingReportStatements,
  closeSummaryStatements,
} from './conversationSourceWithdrawals';
import { closeCitingVoiceDeliveries } from './periodRecordMarks';
import { tableNames } from './resultsClosedToMemory';
import { closeEarlierResults } from './reviewedMemoryDeletion';
import { recordReportSourceEdits } from './savedReportSourceEdits';

/** Present once the results of earlier builds were checked. It holds no row. */
const checked = 'corrected_transcript_results_checked';

/** The indexed expression of transcript_segments_recent_memory_superseded_idx.
 * SQLite searches that index only for a value without a column type, so a column
 * is compared as `+column`. */
const supersedes = (row: string) =>
  `CASE WHEN json_valid(${row}.payload_json) THEN json_extract(${row}.payload_json,'$.supersedesId') END`;

/** SQL condition: the citation `s` in `table` names a transcript sentence that
 * was corrected after the result `s.<owner>` used it, or a record made from one.
 * A result over the corrected sentence also names the earlier revisions as its
 * origin, and it stays open. */
const outdated = (table: string, owner: 'artifact_id' | 'summary_id') =>
  `(s.record_kind = 'transcript_segment' AND EXISTS (
      SELECT 1 FROM transcript_segments newer WHERE ${supersedes('newer')} = +s.record_id
        AND NOT EXISTS (SELECT 1 FROM ${table} own WHERE own.${owner} = s.${owner}
          AND own.record_kind = 'transcript_segment' AND own.record_id = newer.id))
    OR EXISTS (SELECT 1 FROM transcript_artifact_staleness stale
      WHERE stale.artifact_kind = s.record_kind AND stale.artifact_id = s.record_id))`;

/** Close, once, the results that an earlier build left open when a transcript
 * sentence was corrected (see transcriptCorrection). Both revisions are still
 * stored, so the links tell which results used the earlier one. No result is
 * deleted or rewritten (see closeEarlierResults).
 *
 * Runs in the startup transaction after every trigger is the current one,
 * because the triggers of earlier builds could delete what a mark closes. */
export async function closeResultsOverCorrectedTranscripts(tx: SqlExecutor) {
  const present = await tableNames(tx);
  if (present.has(checked) || !present.has('transcript_segments')) return;
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${checked} (
    singleton INTEGER PRIMARY KEY NOT NULL)`);
  const { rows } = await tx.execute(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM transcript_artifact_staleness)
      OR EXISTS (SELECT 1 FROM transcript_segments newer WHERE ${supersedes('newer')} IS NOT NULL)`,
  );
  if (!rows.length) return closeEarlierResults(tx, []);
  const summaries = `SELECT s.summary_id AS id FROM symptom_summary_sources s
    WHERE ${outdated('symptom_summary_sources', 'summary_id')}`;
  // A replaced Daily Summary is closed already, so its receipt is not new and
  // no trigger erases the carried summary that was written from it.
  const carried = await tx.execute(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM (${summaries}) used WHERE ${inSummaryBasis("'generated_summary'", 'used.id')})`,
  );
  await closeEarlierResults(tx, [
    ...(carried.rows.length ? eraseCarriedSummaryStatements : []),
    ...closeSummaryStatements(summaries),
    ...(present.has('research_artifact_sources')
      ? [
          recordReportSourceEdits(
            'generated_research',
            `SELECT 'research-' || s.artifact_id AS id FROM research_artifact_sources s
              WHERE ${outdated('research_artifact_sources', 'artifact_id')}`,
          ),
        ]
      : []),
    ...citingReportStatements(
      outdated('conversation_artifact_sources', 'artifact_id'),
    ),
    closeCitingVoiceDeliveries(
      outdated('conversation_voice_delivery_sources', 'artifact_id'),
      's',
    ),
  ]);
}
