import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { CapturePeriodReads } from './conversationPeriodReadLease';

type Readers = { readSource: unknown; revalidateEvidence: unknown };
let canonical: Readers | undefined;

/** Called synchronously after the registry class definition, before callers can
 * replace its prototype. The first provenance cannot be reissued by a wrapper. */
export function registerEvidenceRegistryReaders(readers: Readers) {
  canonical ??= {
    readSource: readers.readSource,
    revalidateEvidence: readers.revalidateEvidence,
  };
}

/** Cycle-free lookup: neither this module nor its callers initialize the registry. */
export function ownsEvidenceRegistryReaders(readers: Readers) {
  return (
    canonical !== undefined &&
    readers.readSource === canonical.readSource &&
    readers.revalidateEvidence === canonical.revalidateEvidence
  );
}

/** Capture-specific read scopes belong to the exact registered stock pair.
 * Custom or replaced readers keep their original two-argument contract. */
export function readCaptureRegistrySource(
  registry: LocalEvidenceReferenceRegistry,
  reference: EvidenceReference,
  signal: AbortSignal,
  periods?: CapturePeriodReads,
) {
  return ownsEvidenceRegistryReaders(registry)
    ? registry.readSource(reference, signal, periods ?? 'capture-source')
    : registry.readSource(reference, signal);
}
