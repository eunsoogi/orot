import { overviewWorkoutHeartRateReceipt } from './overviewWorkoutHeartRateEvidence';
import { stableEvidenceReference } from './stableEvidenceReference';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';
import { overviewHeartRateLocator } from './overviewHeartRateEvidence';

/** A previous grant can restore its local source UI, not grant a new outbound context. */
export function hasTypedHeartRateSource(
  references: readonly EvidenceReference[],
  registry?: LocalEvidenceReferenceRegistry,
) {
  return references.some(reference => {
    const locator = (registry?.resolve(reference) ?? reference).locator;
    if (
      overviewHeartRateLocator(locator) ||
      overviewWorkoutHeartRateReceipt(locator)
    )
      return true;
    return Boolean(
      locator &&
      typeof locator === 'object' &&
      'kind' in locator &&
      (locator.kind === overviewHeartRateComparisonView ||
        (locator.kind === 'health_context_period' &&
          'window' in locator &&
          locator.window &&
          typeof locator.window === 'object' &&
          'typedHeartRateCategory' in locator.window)),
    );
  });
}

type SourceGuard = {
  acquire(): { current(): boolean; dispose(): void } | undefined;
  reprove(signal: AbortSignal): Promise<boolean>;
  confirmDispatch?(): Promise<boolean>;
  confirmRevalidation?(): Promise<boolean>;
};

type DispatchGrant = {
  readonly referenceKey: string;
  readonly current: () => boolean;
  readonly recheck: () => Promise<boolean>;
  readonly source: SourceGuard;
  spent: boolean;
};

/** Owned by the current bundle rather than the shared registry; no later turn can reuse the grant. */
export function createTypedHeartRateDispatch() {
  let grant: DispatchGrant | undefined;
  async function revalidate(
    registry: LocalEvidenceReferenceRegistry,
    references: readonly EvidenceReference[],
    signal: AbortSignal,
  ) {
    if (
      !grant ||
      !grant.current() ||
      signal.aborted ||
      references.some(
        reference =>
          hasTypedHeartRateSource([reference], registry) &&
          stableEvidenceReference(reference) !== grant?.referenceKey,
      )
    )
      return false;
    return (
      (await grant.recheck()) &&
      !signal.aborted &&
      grant.current() &&
      (await grant.source.confirmRevalidation?.()) !== false &&
      !signal.aborted &&
      grant.current()
    );
  }
  return {
    active: () => grant,
    bind(
      reference: EvidenceReference,
      current: () => boolean,
      recheck: () => Promise<boolean>,
      source: SourceGuard,
    ) {
      if (grant)
        throw new Error('The typed heart-rate scope is already owned.');
      grant = {
        referenceKey: stableEvidenceReference(reference),
        current,
        recheck,
        source,
        spent: false,
      };
    },
    revalidate,
    async revalidatePublication(
      registry: LocalEvidenceReferenceRegistry,
      references: readonly EvidenceReference[],
      signal: AbortSignal,
    ) {
      if (signal.aborted || !grant?.current()) return false;
      const witness = grant.source.acquire();
      if (!witness) return false;
      try {
        // The last recipient check can await after the source SQL has proved
        // the citation. Keep one canonical epoch over both to reject a
        // committed write in that otherwise unguarded interval.
        return (
          (await revalidate(registry, references, signal)) &&
          witness.current() &&
          (await registry.revalidateEvidence(references, signal)) &&
          witness.current() &&
          (await revalidate(registry, references, signal)) &&
          !signal.aborted &&
          grant.current() &&
          witness.current()
        );
      } finally {
        witness.dispose();
      }
    },
  };
}
export type TypedHeartRateDispatch = ReturnType<
  typeof createTypedHeartRateDispatch
>;
