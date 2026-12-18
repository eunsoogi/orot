import type { LocalActionTool } from '@orot/agent-runtime';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';

// Proof is not part of the tool contract, prompt, consent or cold receipt.
const hasSelectableSource = new WeakMap<LocalActionTool, () => boolean>();

/** Keep the exact selection predicate used by the real action, not a second
 * heuristic about the wording or a second scan of protected storage. */
export function bindPastHistoryActionCandidateProof(
  actions: LocalActionTool[],
  hasSource: () => boolean,
): LocalActionTool[] {
  const [action] = actions;
  if (actions.length === 1 && action?.id === conversationToolIds.statedMemory)
    hasSelectableSource.set(action, hasSource);
  return actions;
}

/** Missing, copied or failed proof never disables a possibly useful write. */
export function isProvenEmptyPastHistoryAction(
  action: LocalActionTool,
): boolean {
  try {
    return hasSelectableSource.get(action)?.() === false;
  } catch {
    return false;
  }
}
