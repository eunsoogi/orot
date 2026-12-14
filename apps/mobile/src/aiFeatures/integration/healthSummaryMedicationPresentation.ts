import type { EvidenceReference } from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type { HealthSummaryReference } from '../../ragConversation/healthSummary';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';

type Window = HealthSummaryReference['window'];

function exactPeriodTopic(
  reference: EvidenceReference,
  window: Window,
  registry: LocalEvidenceReferenceRegistry,
) {
  const locator = registry.resolve(reference)?.locator;
  if (
    !locator ||
    typeof locator !== 'object' ||
    !('kind' in locator) ||
    locator.kind !== 'health_context_period' ||
    !('window' in locator) ||
    stableJson(locator.window) !== stableJson(window)
  )
    return;
  return locator;
}

/** Validate all original admitted references before any display filtering. */
export function healthSummaryPeriodReferences(
  references: readonly EvidenceReference[],
  window: Window,
  registry: LocalEvidenceReferenceRegistry,
  documentAdmits: (reference: EvidenceReference, window: Window) => boolean,
) {
  return (
    references.length > 0 &&
    references.every(
      reference =>
        documentAdmits(reference, window) ||
        Boolean(exactPeriodTopic(reference, window, registry)),
    )
  );
}

/** A scoped medication aggregate reports routine records, not a verified
 * regimen change. Keep its original references in protected run lineage. */
export function withoutRoutineMedicationSections(
  analysis: DiseaseHypothesisAnalysis,
  window: Window,
  registry: LocalEvidenceReferenceRegistry,
): DiseaseHypothesisAnalysis {
  const hypotheses = analysis.hypotheses.filter(section => {
    const all = [...section.supportingEvidence, ...section.contraryEvidence];
    return (
      !all.length ||
      !all.every(ref => {
        const locator = exactPeriodTopic(ref, window, registry);
        return locator && 'topic' in locator && locator.topic === 'medications';
      })
    );
  });
  return hypotheses.length === analysis.hypotheses.length
    ? analysis
    : { ...analysis, hypotheses };
}
