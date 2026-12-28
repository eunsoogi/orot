import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { hasOwnedBoundConversationCapture } from './evidenceCaptureBatch';
import type { AiFeatureLocalData } from './localData';
import { restoreRetainedSources } from './restoreRetainedSources';
import { captureConversationSources } from './captureConversationSources';
import { stableJson } from './evidenceUtils';

type VerifiedAlias = {
  readonly alias: EvidenceReference;
  readonly verified: ReadonlySet<string>;
};

// Only descriptor-owned restoration is serialized. This does not deduplicate searches or replace readers.
const pending = new WeakMap<
  LocalEvidenceReferenceRegistry,
  Map<string, Promise<VerifiedAlias>>
>();

function matchingEntries(
  registry: LocalEvidenceReferenceRegistry,
  original: string,
) {
  return registry
    .snapshot()
    .entries.filter(row => stableJson(row.original) === original);
}

/** Reuse an existing alias only after every matching entry in the registry
 * proves the complete durable descriptor. Multiple valid paths to the same
 * record (for example a direct read and a parent-bound conversation citation)
 * are allowed, while any existing reader veto or unverified concurrent alias
 * is still refused. */
export async function reuseResearchInputAliases(
  sources: readonly SavedSummarySource[],
  registry: LocalEvidenceReferenceRegistry,
  data: AiFeatureLocalData,
  signal: AbortSignal,
): Promise<Map<string, EvidenceReference>> {
  let operations = pending.get(registry);
  if (!operations) {
    operations = new Map();
    pending.set(registry, operations);
  }
  const mapping = new Map<string, EvidenceReference>();
  const sameVerifiedSet = (
    original: string,
    alias: EvidenceReference,
    verified: ReadonlySet<string>,
  ) => {
    const matches = matchingEntries(registry, original);
    return (
      matches.length > 0 &&
      matches.length === verified.size &&
      verified.has(stableJson(alias)) &&
      matches.every(row => verified.has(stableJson(row.alias)))
    );
  };
  for (const source of sources) {
    if (signal.aborted)
      throw new Error('Research input restoration cancelled.');
    const descriptor = stableJson(source),
      original = stableJson(source.reference);
    let operation = operations.get(descriptor);
    if (!operation) {
      operation = (async () => {
        let matches = matchingEntries(registry, original);
        if (!matches.length) {
          const result = await restoreRetainedSources([source], registry, data);
          if (result.sourceChanged) throw new Error('Research input changed.');
          matches = matchingEntries(registry, original);
        }
        if (!matches.length || signal.aborted)
          throw new Error('Research input alias unavailable.');
        const verified = new Set<string>();
        for (const match of matches) {
          const captured = await captureConversationSources(
            [match.alias],
            registry,
            signal,
          );
          if (
            captured.sources.length !== 1 ||
            stableJson(captured.sources[0]) !== descriptor ||
            signal.aborted
          )
            throw new Error('Research input descriptor changed.');
          verified.add(stableJson(match.alias));
        }
        // Prefer an unbound direct reader so research citations do not inherit
        // an unrelated conversation parent's lifecycle checks.
        const alias = (
          matches.find(
            row => !hasOwnedBoundConversationCapture(registry, row.alias),
          ) ?? matches[0]!
        ).alias;
        if (!sameVerifiedSet(original, alias, verified))
          throw new Error('Ambiguous research input alias.');
        return { alias, verified };
      })();
      operations.set(descriptor, operation);
    }
    try {
      const result = await operation;
      if (signal.aborted)
        throw new Error('Research input restoration cancelled.');
      if (!sameVerifiedSet(original, result.alias, result.verified))
        throw new Error('Ambiguous research input alias.');
      mapping.set(original, result.alias);
    } finally {
      if (operations.get(descriptor) === operation)
        operations.delete(descriptor);
    }
  }
  return mapping;
}
