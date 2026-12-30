import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

/** Whether every cited source still opens with the contents that were cited. */
export async function sourcesOpen(
  registry: Pick<LocalEvidenceReferenceRegistry, 'readSource'>,
  references: readonly EvidenceReference[],
  signal: AbortSignal,
): Promise<boolean> {
  for (const reference of references)
    if ((await registry.readSource(reference, signal)).status !== 'available')
      return false;
  return true;
}
