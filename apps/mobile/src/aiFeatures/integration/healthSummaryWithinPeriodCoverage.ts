import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextTool';
import { HEALTH_CONTEXT_TOPICS } from '../../healthEvidence/healthContext/types';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { takeExplicitRecentHealthSummary } from '../../ragConversation/explicitRecentHealthSummary';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { createLinkedAbortController } from './linkedAbortController';
import type { requireSelectedAi } from './provider';
import { warmConversationProviderGuard } from './warmConversationProviderGuard';

/** Supply coverage only inside the already authorized lookup. A bare no-period
 * first call is covered too: the bound tool still resolves the same default
 * period, so only the topic selection is widened, never the dates or consent. */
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
    !isOnDeviceAppDataProvider(selected.provider.id) ||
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
          // Only the first search is widened. A bare first call keeps its omitted
          // period so the bound tool resolves the unchanged default window.
          if (!first || !parsed || !parseHealthContextToolInput(parsed, false))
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
          // No available default period is a true no-data result, not a partial scan.
          if (
            !parsed.window &&
            'items' in batch &&
            !batch.items.length &&
            batch.coverage.every(
              item => !item.truncated && !item.unavailable && !item.gaps.length,
            )
          ) {
            incomplete = false;
            return batch;
          }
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
