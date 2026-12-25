import { VisitQuestionSchema } from '@orot/domain';
import { visitRecordOutlivedSource, type SqlExecutor } from '@orot/storage';
import type { LocalHealthEvidenceRecord } from '../healthEvidence/localEvidenceQueries';
import { legacyVisitPeriodAvailable } from './legacyVisitPeriodQuarantine';
import { restsOnEditedSource } from './visitGeneratedSourcePolicy';
import {
  questionRestsOnDeletedRecord,
  resultsRestOnDeletedRecord,
} from './restsOnDeletedRecord';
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
      !(await questionRestsOnDeletedRecord(tx, entry.record)) &&
      (await legacyVisitPeriodAvailable(tx, entry.record))
    );
  if (entry.kind === 'visit_question_record') {
    for (const { generatedArtifactSources: results } of entry.record
      .questionSources ?? [])
      if (
        (await restsOnEditedSource(tx, results)) ||
        (await resultsRestOnDeletedRecord(tx, results))
      )
        return false;
    // The answer holds the text of its question.
    const question = await storedQuestion(tx, entry.record.questionId);
    if (question && (await questionRestsOnDeletedRecord(tx, question)))
      return false;
    return officialVisitPeriodAvailable(tx, entry.record);
  }
  return true;
}

async function storedQuestion(tx: SqlExecutor, id: string) {
  const { rows } = await tx.execute(
    'SELECT payload_json FROM visit_questions WHERE id = ?',
    [id],
  );
  return rows.length
    ? VisitQuestionSchema.parse(JSON.parse(String(rows[0]!.payload_json)))
    : undefined;
}
