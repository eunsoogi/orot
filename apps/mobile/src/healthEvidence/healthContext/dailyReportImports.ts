import type { DailyReportSourceCoverage } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import type { SnapshotRevisionInput } from './finishDailyReportSnapshot';
import { readDailyReportDocuments } from './dailyReportDocuments';
import { readDailyReportTranscripts } from './dailyReportTranscripts';
import type { DailyReportCalendarWindow } from './dailyReportWindow';

/** Imported documents, then recording transcripts, of the report day, read in
 * the snapshot transaction with their own revisions and coverage. */
export async function readDailyReportImports(
  tx: SqlExecutor,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
) {
  const values: LocalHealthEvidenceRecord[] = [];
  const revisions: SnapshotRevisionInput[] = [];
  const coverage: DailyReportSourceCoverage[] = [];
  for (const read of [readDailyReportDocuments, readDailyReportTranscripts]) {
    const added = await read(tx, calendar, scope);
    values.push(...added.values);
    revisions.push(...added.revisions);
    if (added.coverage) coverage.push(added.coverage);
  }
  return { values, revisions, coverage };
}
