import { reportSourceEdited } from './savedReportSourceEdits';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import {
  savedBodyTime,
  savedBodyDisplayTime,
} from './savedReportBodyAdmission';

export const dailyReportHistoricalBodies = 'daily_report_historical_bodies';

/** One positive receipt serves exact Records catalog eligibility and body
 * reading: the run was only replaced or its records were edited or deleted,
 * and its day was not deleted. The older receipt, issued for a narrower set of
 * inputs, still serves runs saved before the first one existed. It is not a
 * live-source or deletion authorization. */
export const historicalDailyBodyVisible = `(${reportSourceEdited('generated_summary', 'r.id')} AND EXISTS (
  SELECT 1 FROM daily_report_heads h WHERE h.identity_key=d.identity_key AND h.deleted=0
)) OR EXISTS (
  SELECT 1 FROM ${dailyReportHistoricalBodies} b
  JOIN ${summaryCatalogRevisions} v ON v.summary_id=b.run_id AND v.revision=b.body_revision
  JOIN daily_report_revisions n ON n.run_id=b.successor_run_id AND n.identity_key=b.identity_key AND n.revision=b.revision+1
  JOIN symptom_summary_runs next ON next.id=n.run_id
  JOIN ${summaryCatalogRevisions} w ON w.summary_id=n.run_id AND w.revision=b.successor_body_revision
  JOIN health_context_generation g ON g.singleton=1 AND g.deletions=b.deletion_generation
  WHERE b.run_id=r.id AND b.identity_key=d.identity_key AND b.revision=d.revision
    AND EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=b.run_id)
)`;

/** Compose the shared admission when a read executes: the legacy period
 * owner is also loaded by startup storage and may still be initializing. */
export const historicalDailyBodyAdmitted = () =>
  `(${savedBodyDisplayTime(savedBodyTime('1'), '1')}) AND (${historicalDailyBodyVisible})`;
