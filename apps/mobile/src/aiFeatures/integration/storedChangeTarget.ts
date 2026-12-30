import type {
  ConversationChangeTarget,
  ProposedConversationChange,
} from '../../memory/conversationChangeText';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

type Registry = Pick<LocalEvidenceReferenceRegistry, 'originalOf'>;

/** The stored item behind the evidence ID that a model names. A model only sees
 * an alias. `content` is what it read there, when the caller has it. */
export function storedChangeTarget(
  evidenceId: string,
  registry: Registry,
  content = '',
): ConversationChangeTarget['evidence'] {
  const original = registry.originalOf(evidenceId);
  if (!original) return undefined;
  const locator = (original.locator ?? {}) as {
    readonly kind?: unknown;
    readonly sourceIds?: unknown;
  };
  // The search copy of a memory names the note that it was made from.
  const notes =
    locator.kind === 'agent_memory' && Array.isArray(locator.sourceIds)
      ? locator.sourceIds.map(String)
      : [];
  return {
    ids: [original.sourceId, original.evidenceId, ...notes],
    content,
    ...(locator.kind === 'health_context_period' && {
      fixed: 'health' as const,
    }),
  };
}

export const storedChangeTargets = (
  changes: readonly ProposedConversationChange[] = [],
  registry: Registry,
): readonly ProposedConversationChange[] =>
  changes.map(change => {
    const named = change.target?.evidence;
    const evidence = named?.ids
      .map(id => storedChangeTarget(id, registry, named.content))
      .find(Boolean);
    return evidence
      ? { ...change, target: { words: change.target!.words, evidence } }
      : change;
  });
