import type { RegistryEntry } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

/** A tapped link opens its current target when the entry can, whether or not
 * it changed since the result was saved. Otherwise a clicked generated
 * citation is the only read that can use a saved proof.
 * A normal read retains the live validator. */
export async function readRegistrySource(
  entry: RegistryEntry | undefined,
  signal: AbortSignal,
  scope?: 'saved-source',
): Promise<EvidenceSourceReadResult> {
  if (!entry || signal.aborted) return { status: 'unavailable' };
  try {
    if (scope && entry.openSaved) return await entry.openSaved(signal);
    const mode: 'saved-source'[] =
      scope && entry.original.sourceKind === 'generated_artifact'
        ? [scope]
        : [];
    const read = () => entry.readSource(signal, ...mode);
    const current = await read();
    if (current.status !== 'available') return current;
    if (signal.aborted) return { status: 'unavailable' };
    if (!(await entry.validate(signal, ...mode))) {
      const latest = await read();
      return latest.status === 'missing' || latest.status === 'unavailable'
        ? latest
        : { status: 'changed' };
    }
    return current;
  } catch {
    return { status: 'unavailable' };
  }
}
