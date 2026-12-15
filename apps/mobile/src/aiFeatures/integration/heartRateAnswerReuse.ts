import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { overviewHeartRateLocator } from './overviewHeartRateEvidence';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';
import { overviewWorkoutHeartRateReceipt } from './overviewWorkoutHeartRateEvidence';

/** Whether an answer cites a heart-rate category read or an Overview
 * heart-rate value. Such an answer stays readable with its sources, but its
 * text is not reused as prior dialogue or saved-conversation evidence in a
 * later turn. Earlier answers of this kind were approved for one answer
 * only, and their saved scope looks the same as a new read. A later turn can
 * read the value again through `local-health-context` instead. */
export function hasHeartRateAnswerSource(
  references: readonly EvidenceReference[],
  registry?: LocalEvidenceReferenceRegistry,
) {
  return references.some(reference => {
    const locator = (registry?.resolve(reference) ?? reference).locator;
    if (
      overviewHeartRateLocator(locator) ||
      overviewWorkoutHeartRateReceipt(locator)
    )
      return true;
    return Boolean(
      locator &&
      typeof locator === 'object' &&
      'kind' in locator &&
      (locator.kind === overviewHeartRateComparisonView ||
        (locator.kind === 'health_context_period' &&
          'window' in locator &&
          locator.window &&
          typeof locator.window === 'object' &&
          'typedHeartRateCategory' in locator.window)),
    );
  });
}
