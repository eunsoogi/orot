import { visitRecordOutlivedSource, type SqlExecutor } from '@orot/storage';
import type { LocalHealthEvidenceRecord } from '../healthEvidence/localEvidenceQueries';
import { legacyVisitPeriodAvailable } from './legacyVisitPeriodQuarantine';
import { restsOnEditedSource } from './visitGeneratedSourcePolicy';
import { officialVisitPeriodAvailable } from './legacyOfficialVisitPeriodQuarantine';

/** Provider candidates, selected chunks and source detail all use the same artifact policy.
 * A list or answer that outlived a deleted source is for display only. */
export async function visitPeriodEvidenceAvailable(
  tx: SqlExecutor,
  entry: LocalHealthEvidenceRecord,
) {
  if (
    (entry.kind === 'visit_question' ||
      entry.kind === 'visit_question_record') &&
    (await visitRecordOutlivedSource(tx, entry.kind, entry.record.id))
  )
    return false;
  if (entry.kind === 'visit_question')
    return (
      !(await restsOnEditedSource(tx, entry.record.generatedArtifactSources)) &&
      (await legacyVisitPeriodAvailable(tx, entry.record))
    );
  if (entry.kind === 'visit_question_record') {
    for (const snapshot of entry.record.questionSources ?? [])
      if (await restsOnEditedSource(tx, snapshot.generatedArtifactSources))
        return false;
    return officialVisitPeriodAvailable(tx, entry.record);
  }
  return true;
}
