import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import { completeVisitHealthContextFacts } from './healthContextFacts';
import { visitPeriodHasData } from './overviewVisitPeriodEmptyProof';
import type { VisitQuestionRefusalReason } from './saveRefusal';

/** A period that got or lost a row is still the cited period while it has data.
 * The caller then checks the quoted dates and values against this content. */
export function currentCitedPeriod(
  scope: HealthContextScope,
  citedRevision: string,
  report: HealthContextReport,
):
  | { readonly content: string }
  | { readonly refused: VisitQuestionRefusalReason } {
  return healthContextRevision(scope, report) !== citedRevision &&
    !visitPeriodHasData(report)
    ? { refused: 'source_deleted' }
    : { content: completeVisitHealthContextFacts(scope, report) };
}

/** Reads the period inside the transaction that saves the question, so that no
 * record can change between this read and the write. */
export async function readCitedPeriod(
  tx: SqlExecutor,
  source: VisitQuestionHealthContextSource,
) {
  return currentCitedPeriod(
    source.scope,
    source.revision,
    await readHealthContextReport(tx, source.scope.window, [
      source.scope.topic,
    ]),
  );
}
