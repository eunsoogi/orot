import type { EvidenceReference } from '@orot/agent-runtime';
import {
  isPeriodSummarySource,
  type SavedSummarySource,
  type SavedPeriodSummarySource,
} from '../../diseaseHypotheses/savedSummaries';
import { stableEvidenceReference, stable } from './stableEvidenceReference';
import { scopedHealthProofForAlias } from './scopedHealthAliasBinding';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import type { scopedHealthLiveProof } from '../../healthEvidence/healthContext/scopedHealthLiveProof';
import { RetainedSourceInvalidError } from './retainedSourceError';

type Proof = NonNullable<ReturnType<typeof scopedHealthLiveProof>>;
const captured = new WeakMap<SavedPeriodSummarySource, readonly Proof[]>();
export const capturedScopedConversationPeriod = (
  source: SavedPeriodSummarySource,
) => (isPeriodSummarySource(source) ? captured.get(source) : undefined);
export const scopedConversationPeriodKey = (
  source: SavedPeriodSummarySource,
) =>
  isPeriodSummarySource(source)
    ? stable([
        stableEvidenceReference(source.reference),
        source.scope,
        source.revision,
        source.deletionGeneration,
      ])
    : undefined;

/** The actual capture has already read and validated this exact reference.
 * Preserve its original event authority, never mint from a matching scope. */
export function bindCapturedConversationPeriod(
  registry: LocalEvidenceReferenceRegistry,
  alias: EvidenceReference,
  source: SavedSummarySource,
) {
  if (!isPeriodSummarySource(source)) return;
  const binding = scopedHealthProofForAlias(registry, alias);
  if (!binding?.proof) return;
  const original = registry.resolve(alias);
  if (
    !binding.run.current() ||
    binding.run.nativeRetired() ||
    !original ||
    stableEvidenceReference(original) !==
      stableEvidenceReference(source.reference) ||
    stable(parseHealthContextScope(original.locator)) !==
      stable(source.scope) ||
    original.evidenceRevision !== source.revision ||
    binding.proof.run !== binding.run
  )
    throw new RetainedSourceInvalidError(
      'The original period capture retired.',
    );
  captured.set(source, [binding.proof]);
}

/** Capture deduplication keeps every original witness. Equal unbound
 * display/source data cannot overwrite a positively bound original. */
export function mergeCapturedConversationPeriods<T extends SavedSummarySource>(
  previous: T | undefined,
  next: T,
): T {
  if (
    !previous ||
    !isPeriodSummarySource(previous) ||
    !isPeriodSummarySource(next)
  )
    return next;
  const old = captured.get(previous),
    fresh = captured.get(next);
  if (!old) return next;
  if (!fresh) return previous;
  if (
    scopedConversationPeriodKey(previous) !== scopedConversationPeriodKey(next)
  )
    throw new RetainedSourceInvalidError(
      'The retained health source identity changed.',
    );
  captured.set(next, [...new Set([...old, ...fresh])]);
  return next;
}

/** The existing tool projection strips display-only reference fields while
 * retaining the exact original raw period identity and revision. */
export function carryCapturedToolPeriod(
  original: SavedPeriodSummarySource,
  projected: SavedPeriodSummarySource,
) {
  const proofs = captured.get(original);
  if (!proofs) return;
  if (
    stable(original.scope) !== stable(projected.scope) ||
    original.revision !== projected.revision ||
    original.deletionGeneration !== projected.deletionGeneration ||
    original.reference.sourceKind !== projected.reference.sourceKind ||
    original.reference.sourceId !== projected.reference.sourceId ||
    original.reference.evidenceId !== projected.reference.evidenceId ||
    original.reference.sourceRevision !== projected.reference.sourceRevision ||
    original.reference.evidenceRevision !== projected.reference.evidenceRevision
  )
    throw new RetainedSourceInvalidError('The tool period projection changed.');
  captured.set(projected, proofs);
}
