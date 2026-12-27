import type { SqlExecutor } from '@orot/storage';
import type { SavedSummaryReadStatus } from '../diseaseHypotheses/savedSummaries';
import { reportSourceEdited } from './savedReportSourceEdits';
import { decodeSavedSymptomSummary } from './symptomSummaryStorageCodec';
import { visibleSummary } from './symptomSummaryQuarantine';

/** Return a content-free reason for quarantined legacy rows. CASE prevents their
 * retained text from crossing the storage boundary; sourceChanged keeps its prior meaning.
 * Only a `display` read gets that text, always as changed, so nothing binds to
 * its sources. A marker without a display receipt means that the row was
 * rewritten or replaced, so its text is not the saved one. */
export async function readSavedSummaryStatus(
  database: SqlExecutor,
  id: string,
  display = false,
): Promise<SavedSummaryReadStatus | null> {
  const result = await database.execute(
    `SELECT CASE WHEN policy.status = 'quarantined' AND ?2 = 0 THEN NULL ELSE r.result_json END AS result_json,
      policy.status AS policy_status,
      EXISTS (SELECT 1 FROM conversation_invalid_summaries invalid WHERE invalid.id = r.id) AS invalid
     FROM symptom_summary_runs r LEFT JOIN summary_period_policy policy ON policy.summary_id = r.id
     WHERE r.id = ?1 AND ${
       display
         ? `(NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries closed WHERE closed.id = r.id) OR ${reportSourceEdited('generated_summary', 'r.id')})`
         : `(policy.status = 'quarantined' OR (${visibleSummary}))`
     }`,
    [id, Number(display)],
  );
  const quarantined = result.rows[0]?.policy_status === 'quarantined';
  if (quarantined && !display)
    return { status: 'unavailable', reason: 'legacy_period_unverified' };
  const summary = decodeSavedSymptomSummary(result.rows[0]?.result_json);
  return summary
    ? { summary, sourceChanged: quarantined || result.rows[0]?.invalid === 1 }
    : null;
}
