import type {
  RegistryEntry,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { validationContext } from './evidenceValidationContext';
import { periodCaptureReaders } from './periodCaptureReaders';
import type { CapturePeriodReads } from './conversationPeriodReadLease';
import { RetainedSourceInvalidError } from './retainedSourceError';

/** A tapped link opens its current target when the entry can, whether or not
 * it changed since the result was saved. Otherwise a clicked generated
 * citation is the only read that can use a saved proof.
 * A normal read (even without period capture) retains the live validator. */
export async function readRegistrySource(
  registry: LocalEvidenceReferenceRegistry,
  entry: RegistryEntry | undefined,
  signal: AbortSignal,
  scope?: CapturePeriodReads | 'saved-source' | 'capture-source',
): Promise<EvidenceSourceReadResult> {
  if (!entry || signal.aborted) return { status: 'unavailable' };
  try {
    if (scope === 'saved-source' && entry.openSaved)
      return await entry.openSaved(signal);
    const saved =
      scope === 'saved-source' &&
      entry.original.sourceKind === 'generated_artifact';
    const readers = () =>
      periodCaptureReaders(
        registry,
        entry,
        typeof scope === 'string' ? undefined : scope,
      );
    const read = () =>
      saved
        ? readers().readSource(signal, 'saved-source')
        : readers().readSource(signal);
    const current = await read();
    if (current.status !== 'available') return current;
    if (signal.aborted) return { status: 'unavailable' };
    const selected = readers();
    const context = validationContext([selected.validate]);
    if (
      !(await selected.validate(
        signal,
        saved ? { ...context, savedSource: true } : context,
      )) ||
      !(await context.confirm())
    ) {
      const latest = await read();
      return latest.status === 'missing' || latest.status === 'unavailable'
        ? latest
        : { status: 'changed' };
    }
    return current;
  } catch (error) {
    // Capture requires exact live authority, unlike display of a saved source.
    // Preserve a known retired identity, never turn it into retryable debt.
    if (
      scope &&
      scope !== 'saved-source' &&
      error instanceof RetainedSourceInvalidError
    )
      return { status: 'changed' };
    return { status: 'unavailable' };
  }
}
