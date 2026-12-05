import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/**
 * One stored source's stable identity: kind, source and evidence IDs with
 * their revisions, and the exact location. Display names and tool aliases are
 * not part of it, so one source cited under two names counts once, while two
 * different sources that share a name stay two.
 */
export function evidenceSourceKey(reference: unknown): string | undefined {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference))
    return undefined;
  const value = reference as Record<string, unknown>;
  return stableJson([
    value.sourceKind,
    value.sourceId,
    value.sourceRevision,
    value.evidenceId,
    value.evidenceRevision,
    value.locator ?? null,
  ]);
}

/** Display-only count of distinct stored sources; 0 when none is valid. */
export function evidenceSourceCount(references: readonly unknown[]): number {
  return new Set(references.flatMap(item => evidenceSourceKey(item) ?? []))
    .size;
}

/** Display-only: the distinct stored sources behind the citations an archive
 * shows, so a reopened answer matches its first display and its bookmark. */
export function savedCitationSourceCount(
  citations: unknown,
  shown: readonly { readonly ordinal: number }[],
): number {
  const stored: readonly unknown[] = Array.isArray(citations) ? citations : [];
  return evidenceSourceCount(shown.map(item => stored[item.ordinal]));
}

/** Attach the distinct source count fixed by the save to a committed answer. */
export function withSavedSourceCount<T extends object>(
  outcome: T,
  citations: readonly unknown[],
): T {
  const count = evidenceSourceCount(citations);
  return count ? { ...outcome, savedCitationSourceCount: count } : outcome;
}
