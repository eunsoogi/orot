import { medicalAppointmentCopy as copy } from './copy.ko';
import { classificationFailureMessage } from './classificationFailure';
import type { ClassificationRunResult } from './classificationWorkflow';

export interface ClassificationImportTotals {
  readonly saved: number;
  readonly unchanged: number;
  readonly preserved: number;
}

/**
 * Chooses the single status line after a classification run and its saves.
 * A save failure wins; an unfinished run explains its failure; otherwise the
 * import summary is shown. Unresolved calendar identities show no summary
 * because they are reviewed locally, not reported as "no medical events".
 */
export function classificationOutcomeMessage(
  result: ClassificationRunResult,
  medicalCount: number,
  totals: ClassificationImportTotals,
  saveFailure: string,
): string {
  if (saveFailure) return saveFailure;
  if (result.status !== 'complete')
    return classificationFailureMessage(result.failure);
  if (medicalCount) return copy.importSummary(totals);
  return result.candidates.some(
    candidate => candidate.unresolvedCalendarIdentity,
  )
    ? ''
    : copy.noMedical;
}
