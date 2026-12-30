import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { mealTimeReceipt } from '../../healthEvidence/mealTimeReceipt';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { RetainedSourceInvalidError } from './retainedSourceError';

const generatedKinds: Readonly<
  Record<
    string,
    'generated_summary' | 'generated_conversation' | 'generated_research'
  >
> = {
  symptom_summary: 'generated_summary',
  disease_possibilities: 'generated_summary',
  daily_report: 'generated_summary',
  conversation_turn: 'generated_conversation',
  research_publication: 'generated_research',
  research_web_explanation: 'generated_research',
};

/** The durable identity of one admitted input. */
export function captureEvidenceSource(
  ref: EvidenceReference,
  registry: LocalEvidenceReferenceRegistry,
): SavedSummarySource {
  if (ref.sourceKind === 'external_medical')
    return { reference: ref, records: [] };
  const reference = registry.resolve(ref);
  const retained = registry.retained(ref);
  if (!reference)
    throw new RetainedSourceInvalidError('The cited source is unknown.');
  if (reference.sourceKind === 'generated_artifact') {
    const locator = reference.locator as {
      readonly kind?: unknown;
      readonly type?: unknown;
    } | null;
    const kind =
      locator?.kind === 'generated_artifact'
        ? generatedKinds[String(locator.type)]
        : undefined;
    if (
      !kind ||
      reference.evidenceId !== reference.sourceId ||
      reference.evidenceRevision !== reference.sourceRevision
    )
      throw new RetainedSourceInvalidError(
        'The generated source identity is invalid.',
      );
    return {
      kind,
      reference,
      id: reference.sourceId,
      revision: reference.sourceRevision,
    };
  }
  // A meal time cites the row and its time.
  const meal = mealTimeReceipt(reference);
  if (meal) return { reference, records: [{ kind: 'meal_record', ...meal }] };
  if (retained && 'period' in retained)
    return { kind: 'health_context_period', reference, ...retained.period };
  if (retained && 'records' in retained)
    return { reference, records: retained.records };
  throw new RetainedSourceInvalidError('The cited source cannot be retained.');
}

/** Resolve every admitted input to durable local identities before any derived text is saved. */
export function captureEvidenceSources(
  references: readonly EvidenceReference[],
  registry: LocalEvidenceReferenceRegistry,
) {
  const mapping = new Map<string, EvidenceReference>();
  const sources: SavedSummarySource[] = [];
  for (const ref of references) {
    const key = JSON.stringify(ref);
    if (mapping.has(key)) continue;
    const retained = registry.retained(ref);
    if (retained && 'incompleteLineage' in retained)
      throw new RetainedSourceInvalidError(
        'The generated summary has incomplete input lineage.',
      );
    const source = captureEvidenceSource(ref, registry);
    sources.push(source);
    mapping.set(key, source.reference);
  }
  return { mapping, sources };
}
