import type { EvidenceReference } from '@orot/agent-runtime';
import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import type { HealthSummaryReference } from '../../ragConversation/healthSummary';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import { isObject } from '../../ragConversation/taskHistory';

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

/** A schema key m0/m1 refers to its original row index. Encode shared field
 * names once; the exact medication evidence and source IDs stay unchanged. */
export function compactSummaryMedicationPromptRows(
  medications: readonly unknown[],
  deferNames = false,
) {
  if ((!deferNames && medications.length < 2) || !medications.every(isObject))
    return { medications };
  // Generic Summary renders no routine medication section. The scoped
  // selector only needs slots and recorded status; exact names stay in source.
  const medicationFields = [
    ...new Set(medications.flatMap(row => Object.keys(row))),
  ].filter(field => !deferNames || field !== 'name');
  return {
    medicationFields,
    medications: medications.map(row =>
      medicationFields.map(field => row[field] ?? null),
    ),
  };
}
