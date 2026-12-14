import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextTool';
import { HEALTH_CONTEXT_TOPICS } from '../../healthEvidence/healthContext/types';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { takeExplicitRecentHealthSummary } from '../../ragConversation/explicitRecentHealthSummary';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { createLinkedAbortController } from './linkedAbortController';
import type { requireSelectedAi } from './provider';
import { warmConversationProviderGuard } from './warmConversationProviderGuard';

/** Supply coverage only inside the already authorized lookup. In particular, bare
 * no-period selection retains the existing policy; its default is not changed here. */
export function createHealthSummaryWithinPeriodCoverage(
  selected: ReturnType<typeof requireSelectedAi>,
  parent: AbortSignal,
  observer?: RagConversationObserver,
) {
  const owner = takeExplicitRecentHealthSummary(observer);
  const witness = selected.onDeviceSelectionWitness;
  if (
    !owner ||
    witness?.isCurrent() !== true ||
    selected.provider.id !== APPLE_PROVIDER_ID ||
    selected.modelId !== APPLE_FOUNDATION_MODEL_SELECTION_ID ||
    selected.selection.providerId !== selected.provider.id ||
    selected.selection.modelId !== selected.modelId ||
    selected.option.provider.id !== selected.provider.id ||
    selected.option.modelId !== selected.modelId ||
    selected.option.privacyBoundary !== 'on-device' ||
    selected.remoteProcessing
  )
    return;

  const linked = createLinkedAbortController(parent);
  const { signal } = linked.controller;
  const current = () => {
    if (signal.aborted) return false;
    if (
      !owner.current() ||
      observer?.expectedConversationModel?.isCurrent?.() === false ||
      witness.isCurrent() !== true
    )
      linked.controller.abort();
    return !signal.aborted;
  };
  const reconsider = () => {
    current();
  };
  const unsubscribe = owner.subscribe(reconsider);
  const retire = witness.subscribe(reconsider);
  current();
  let expanded = false;
  let incomplete = false;
  let searched = false;
  return {
    signal,
    current,
    canSave: () => !incomplete && current(),
    // A later Save Retry has no capability from this finished one-use request.
    wasExpanded: () => expanded,
    provider: warmConversationProviderGuard(selected.provider, current),
    tool(guarded: EvidenceSearchTool): EvidenceSearchTool {
      return {
        ...guarded,
        async search(request, runtime) {
          if (!current()) throw new Error('The summary request was retired.');
          const first = !searched;
          searched = true;
          const parsed = guarded.parseInput(request.input);
          // Validate the existing accepted scope, not provider-generated selectors.
          // The second parse disallows medication-only dose history in a broad run.
          // After the first search the bound tool may inject its already admitted
          // range into bare parameters; that is not a fresh explicit period.
          if (
            !first ||
            !parsed?.window ||
            !parseHealthContextToolInput(parsed, false)
          )
            return guarded.search(request, runtime);
          expanded = incomplete = true;
          const batch = await guarded.search(
            {
              ...request,
              input: {
                ...parsed,
                topics: [...HEALTH_CONTEXT_TOPICS],
                detail: 'summary',
              },
            },
            runtime,
          );
          if (!current()) throw new Error('The summary request was retired.');
          if (
            !('items' in batch) ||
            batch.items.length !== HEALTH_CONTEXT_TOPICS.length ||
            batch.coverage.some(
              item => item.truncated || item.unavailable || item.gaps.length,
            )
          )
            throw new Error('The summary topic scan did not complete.');
          incomplete = false;
          return batch;
        },
      };
    },
    dispose() {
      unsubscribe();
      retire();
      linked.dispose();
    },
  };
}
