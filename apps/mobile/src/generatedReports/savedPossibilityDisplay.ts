import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { hasCompleteSummaryLineage } from '../diseaseHypotheses/savedSummaries';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';

/** A saved Disease Possibility report as committed, for display. Its sources
 * were checked when it was saved, and deletions remove it on write. The row
 * is read once: no source is restored, re-read or reviewed, and no "changed"
 * marker reaches the display. */
export async function readSavedPossibilityDisplay(
  database: SqlDatabase,
  id: string,
) {
  const status = await createSymptomSummaryStorage(database).readWithStatus(id);
  if (!status || 'status' in status) return status;
  const saved = status.summary;
  if (
    saved.id !== id ||
    !hasCompleteSummaryLineage(saved) ||
    saved.analysis.presentation !== undefined
  )
    return null;
  const analysis: DiseaseHypothesisAnalysis = {
    ...saved.analysis,
    savedSummary: {
      status: 'saved',
      id: saved.id,
      createdAt: saved.createdAt,
      modelName: saved.modelName,
    },
  };
  return { analysis, revision: fingerprint(saved) };
}
