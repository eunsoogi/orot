import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  SavedSymptomSummary,
  SymptomSummaryStorage,
} from '../../../diseaseHypotheses/savedSummaries';
import type { DiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/types';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { captureSymptomSummarySources } from '../symptomSummarySources';

/** Writes one row the way earlier versions did: every admitted source is
 * captured first, then the result is appended once. The app no longer makes
 * these rows, so tests that reopen them have to write their own. */
export async function appendEarlierSummary(input: {
  readonly storage: Pick<SymptomSummaryStorage, 'append'>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly analysis: DiseaseHypothesisAnalysis;
  readonly id: string;
  readonly createdAt: string;
  /** Model inputs, including ones the result does not cite. */
  readonly admitted?: readonly EvidenceReference[];
}): Promise<SavedSymptomSummary> {
  const { signal } = new AbortController();
  const saved: SavedSymptomSummary = {
    id: input.id,
    createdAt: input.createdAt,
    providerId: 'synthetic',
    modelId: 'synthetic',
    modelName: 'Synthetic',
    inputLineage: 'complete',
    ...(await captureSymptomSummarySources(
      input.analysis,
      input.registry,
      signal,
      input.admitted,
    )),
  };
  await input.storage.append(saved, signal);
  return saved;
}
