import type { EvidenceItem } from '@orot/agent-runtime';
import { chunkStructuredRecord } from '@orot/rag';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import { healthSourceSemantics } from './healthSourceSemantics';
import { readableMaterialText } from './materialValues';
import { stableEvidenceReference } from './stableEvidenceReference';

const admitted = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, string>
>();

function admit(registry: LocalEvidenceReferenceRegistry, item: EvidenceItem) {
  let entries = admitted.get(registry);
  if (!entries) {
    entries = new Map();
    admitted.set(registry, entries);
  }
  entries.set(stableEvidenceReference(item), item.content);
}

/** Keep the source payload intact; opt in only if the locally registered row
 * reproduces the entire redacted structured chunk, semantics and revision. */
export function registerCanonicalMedicationPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
  entry: LocalHealthEvidenceRecord,
): void {
  if (entry.kind !== 'medication_definition') return;
  const original = registry.resolve(item);
  if (
    original?.sourceKind !== 'personal_record' ||
    original.evidenceRevision !== fingerprint(entry.record)
  )
    return;
  const chunk = chunkStructuredRecord(entry.kind, entry.record);
  if (
    original.evidenceId !== chunk.metadata.evidenceId ||
    original.sourceId !== chunk.metadata.sourceId ||
    stableJson(original.locator) !== stableJson(chunk.metadata.evidenceLocator)
  )
    return;
  const semantics = healthSourceSemantics(entry);
  const content = chunk.text + '\nsourceSemantics: ' + stableJson(semantics);
  if (item.content === registry.redactText(readableMaterialText(content)))
    admit(registry, item);
}

/** The caller passes the exact freshly projected native summary bytes, never
 * protected input text or an untrusted tool result. */
export function registerCanonicalSensorPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
  projected: string,
): void {
  const original = registry.resolve(item);
  if (original?.sourceKind !== 'personal_record') return;
  const locator = original.locator as {
    kind?: unknown;
    topic?: unknown;
    references?: readonly unknown[];
  };
  if (
    locator.kind === 'health_overview' &&
    locator.topic === 'sensor_summary' &&
    Array.isArray(locator.references) &&
    locator.references.length > 0 &&
    item.content === projected
  )
    admit(registry, item);
}

export function ownsCanonicalMedicationSensorPromptEvidence(
  registry: LocalEvidenceReferenceRegistry,
  item: EvidenceItem,
): boolean {
  return (
    admitted.get(registry)?.get(stableEvidenceReference(item)) === item.content
  );
}
