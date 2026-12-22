import { bindPossibilityPhotoDisplay } from '../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { hasCompleteSummaryLineage } from '../diseaseHypotheses/savedSummaries';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import { readSavedSummaryStatus } from '../storage/savedSummaryReadStatus';
import { createSymptomSummaryStorage } from '../storage/symptomSummaryStorage';

/** A saved Disease Possibility report as committed, for display. Its sources
 * were checked when it was saved, and deletions remove it on write. The row
 * is read once: no source is restored, re-read or reviewed, and no "changed"
 * marker reaches the display. */
export async function readSavedPossibilityDisplay(
  database: SqlDatabase,
  id: string,
  current?: () => boolean,
) {
  if (current?.() === false) return null;
  const storage = createSymptomSummaryStorage(database);
  // Same preparation as readWithStatus, but for display only, which also opens
  // a result whose period could not be verified. Never start the row
  // query if this exact catalog owner retired during that preparation.
  await storage.prepareRetentionGuards();
  if (current?.() === false) return null;
  const status = await readSavedSummaryStatus(database, id, true);
  if (current?.() === false) return null;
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
  if (!status.sourceChanged && analysis.possibilityPhotoSources) {
    const { isCurrentLocalAgentMemoryDatabase } =
      require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
    if (current?.() === false) return null;
    bindPossibilityPhotoDisplay(
      analysis,
      saved,
      storage,
      () =>
        current?.() !== false && isCurrentLocalAgentMemoryDatabase(database),
    );
  }
  return { analysis, revision: fingerprint(saved) };
}
