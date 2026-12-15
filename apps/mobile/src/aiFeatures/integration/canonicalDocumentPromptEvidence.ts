import { medicalDocumentEvidenceContent } from '@orot/rag';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stable, stableEvidenceReference } from './stableEvidenceReference';

const admitted = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, string>
>();

/** Both live persisted chunks and protected cold reads must reproduce the
 * exact redacted document envelope. A prefix or alias alone cannot select the
 * compact final contract. This performs no read. */
export function registerCanonicalDocumentPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
  records: readonly LocalHealthEvidenceRecord[],
): void {
  const reference = registry.resolve(item);
  if (reference?.sourceKind !== 'personal_record') return;
  const excerpts = records.filter(
    value =>
      value.kind === 'evidence_span' &&
      value.record.id === reference.evidenceId &&
      value.record.sourceRecordId === reference.sourceId,
  );
  const parents = records.filter(
    value =>
      value.kind === 'source_record' &&
      value.record.id === reference.sourceId &&
      value.record.sourceKind === 'medical_document',
  );
  const excerpt = excerpts[0];
  const parent = parents[0];
  if (
    excerpts.length !== 1 ||
    parents.length !== 1 ||
    excerpt?.kind !== 'evidence_span' ||
    parent?.kind !== 'source_record' ||
    excerpt.record.locator?.kind !== 'document_range' ||
    stable(excerpt.record.locator) !== stable(reference.locator)
  )
    return;
  const content = medicalDocumentEvidenceContent(excerpt.record, {
    ...(parent.record.title ? { title: parent.record.title } : {}),
    ingestedAt: parent.record.ingestedAt,
  });
  if (registry.redactText(content) !== item.content) return;
  let entries = admitted.get(registry);
  if (!entries) {
    entries = new Map();
    admitted.set(registry, entries);
  }
  entries.set(stableEvidenceReference(item), item.content);
}

export function ownsCanonicalDocumentPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
): boolean {
  return (
    admitted.get(registry)?.get(stableEvidenceReference(item)) === item.content
  );
}
