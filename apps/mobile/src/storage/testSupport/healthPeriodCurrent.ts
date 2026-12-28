import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';

/** Fails unless the period still has the version that the source names. */
export async function assertHealthPeriodCurrent(
  tx: SqlExecutor,
  source: VisitQuestionHealthContextSource,
) {
  const report = await readHealthContextReport(tx, source.scope.window, [
    source.scope.topic,
  ]);
  if (
    report.deletionGeneration !== source.deletionGeneration ||
    healthContextRevision(source.scope, report) !== source.revision
  )
    throw new Error('The cited health period changed.');
}
