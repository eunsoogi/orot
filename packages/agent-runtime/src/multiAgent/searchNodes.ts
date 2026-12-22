import { requiresNativeLocalReadAuthority } from './nativeLocalReadAuthority';
import { observeModelStage } from './modelStageDiagnostics';
import { allowCheckedEmptyOwnedConsultedRead } from './ownedInitialConsultedRead';
import { executionLimit } from './executionLimits';
import { exceedsEvidenceCapacity } from './evidenceCapacity';
import { availableEvidenceTools, requiresCompleteResearch } from './initialEvidenceSearch';
import { canContinueWithPartialEvidence, hasBlockingCoverage } from './coveragePolicy';
import type { EvidenceBatch } from './contracts';
import { referencesFromBatch, validateEvidenceBatch, serializedReferenceKey } from './evidence';
import { emptySearchStops, misplacedUnavailableMarker, searchToolStatus } from './coveragePolicy';
import {
  canceled,
  completeState,
  reportAcceptedSearch,
  reportProgress,
  stop,
  finishToolEvent,
} from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { canonicalJson, utf8ByteLength } from './protocol';
import { invokePreparedEvidenceSearch, prepareEvidenceSearch } from './prepareEvidenceSearch';
import { toolProviderStop } from './evidenceToolModelBudget';
import { deferEvidenceAdapter } from './modelCallFreshness';
import { observeUntilAbort } from './modelCall';
import type { Runtime } from '@langchain/langgraph/web';
import { evidenceIsFresh } from './toolResultEvidenceFreshness';
import { settleNativeEvidenceRead } from './settleNativeEvidenceRead';
export function createSearchNodes<TResult>(context: RuntimeContext<TResult>) {
  const executeSearch = async (state: WorkflowState, runtime: Runtime) => {
    if (context.signal.aborted) {
      canceled(context);
      return completeState();
    }
    const tool = availableEvidenceTools(context.options, state).find(
      (candidate) => candidate.id === state.selectedToolId,
    );
    if (!tool || !context.researchInput || state.pendingOperation?.kind !== 'tool') {
      stop(
        context,
        'The checkpoint did not contain a safe evidence-search handoff.',
        'stale_evidence',
      );
      return completeState();
    }
    const id = context.pendingNativeToolCallId;
    const protectedRead =
      !!id && tool.execution === 'local_read_only' && requiresNativeLocalReadAuthority(context);
    const owner = protectedRead ? context.nativeLocalReadAuthority : undefined;
    const current = () => !protectedRead || (owner?.callId === id && owner?.current() === true);
    const signal = owner?.signal ?? context.signal;
    const accept = () => {
      if (context.signal.aborted) {
        canceled(context, toolProviderStop(tool));
        return false;
      }
      if (!current()) {
        stop(context, 'The selected local read is no longer authorized.', 'consent_required');
        return false;
      }
      return true;
    };
    if (!accept()) return completeState();
    if (context.beforeTaskInputChange) {
      const fenced = await observeUntilAbort(
        deferEvidenceAdapter(signal, () => context.beforeTaskInputChange!(signal)),
        signal,
      );
      if (!accept()) return completeState();
      if (fenced.kind === 'cancelled') canceled(context, 'not_started');
      else if (fenced.kind !== 'value')
        stop(context, 'The conversation input could not be prepared safely.', 'stale_evidence');
      if (fenced.kind !== 'value') return completeState();
    }
    reportProgress(context, {
      type: 'evidence_search',
      status: 'started',
      sourceKind: tool.sourceKind,
    });
    let batch: EvidenceBatch;
    try {
      const search = () =>
        observeUntilAbort(
          invokePreparedEvidenceSearch(context, state, tool, runtime.store, { signal, current }),
          signal,
        );
      const observe = context.options.onModelStage;
      const searched = await (observe
        ? observeModelStage(observe, 'tool_search_wait', search)
        : search());
      if (!accept()) return completeState();
      if (searched.kind === 'cancelled') {
        canceled(context, toolProviderStop(tool));
        return completeState();
      }
      if (searched.kind === 'error') {
        stop(context, 'The allowlisted evidence search failed.', 'unavailable');
        return completeState();
      }
      if (searched.value.status === 'paused') {
        return {
          pendingOperation: undefined,
          awaitingAuthorization: state.pendingOperation!.operationKey,
        };
      }
      if (searched.value.status === 'cancelled') {
        canceled(context, searched.value.providerStop ?? toolProviderStop(tool));
        return completeState();
      }
      if (searched.value.status === 'recording_selector_required') {
        // End this turn before another provider call; never serialize a recording selection.
        context.researchInput = undefined;
        context.pendingNativeToolCallId = undefined;
        context.nativeToolMessages = undefined;
        stop(context, 'A specific saved recording is required.');
        context.outcome = {
          status: 'needs_clarification',
          reason: 'A specific saved recording is required.',
          clarification: 'recording_selector_required',
        };
        return completeState();
      }
      if (searched.value.status !== 'result') {
        stop(
          context,
          searched.value.status === 'consent_required'
            ? 'User approval is required before the external evidence query can run.'
            : 'The allowlisted evidence search did not produce valid current evidence.',
          searched.value.status === 'invalid_input' ? 'invalid_output' : searched.value.status,
        );
        return completeState();
      }
      batch = searched.value.batch;
    } catch {
      if (!accept()) return completeState();
      if (context.signal.aborted) canceled(context, toolProviderStop(tool));
      else stop(context, 'The allowlisted evidence search failed.', 'unavailable');
      return completeState();
    }
    if (!context.pendingNativeToolCallId)
      reportProgress(context, {
        type: 'evidence_search',
        status: 'completed',
        sourceKind: tool.sourceKind,
      });
    if (context.signal.aborted) {
      canceled(context, toolProviderStop(tool));
      return completeState();
    }
    const normalizedInput = context.researchInput;
    context.researchInput = undefined;
    const invalid = validateEvidenceBatch(
      batch,
      context.options.execution.allowedScope,
      state.budget,
    );
    if (utf8ByteLength(canonicalJson(batch)) > executionLimit(state.budget, 'maxPayloadBytes')) {
      stop(context, 'The evidence result exceeded the payload limit.', 'budget_exceeded');
      return completeState();
    }
    const toolStatus = searchToolStatus(batch);
    const prior = referencesFromBatch(context.currentEvidence);
    const next = referencesFromBatch(batch);
    const priorKeys = new Set(prior.map(serializedReferenceKey));
    const hasDuplicate = next.some((reference) => priorKeys.has(serializedReferenceKey(reference)));
    if (
      invalid ||
      batch.items.some((item) => item.sourceKind !== tool.sourceKind) ||
      batch.coverage.length === 0 ||
      batch.coverage.some((coverage) => coverage.sourceKind !== tool.sourceKind) ||
      misplacedUnavailableMarker(tool, batch)
    ) {
      stop(
        context,
        invalid ?? 'The evidence search did not produce new, scoped evidence.',
        'invalid_output',
      );
      return completeState();
    }
    if (
      !(context.pendingNativeToolCallId && context.options.task.nativeEvidenceProgress) &&
      exceedsEvidenceCapacity(state.budget, prior.length + next.length)
    ) {
      stop(context, 'The evidence item budget was exceeded.', 'budget_exceeded');
      return completeState();
    }
    if (context.pendingNativeToolCallId)
      return settleNativeEvidenceRead(context, state, tool, batch, normalizedInput, hasDuplicate, {
        signal,
        current,
      });
    const owned = allowCheckedEmptyOwnedConsultedRead(context, state, tool, batch);
    const stops = !owned && emptySearchStops(batch, prior.length);
    if (hasDuplicate || (stops && requiresCompleteResearch(context.options, state))) {
      finishToolEvent(context, toolStatus, next);
      context.outcome = {
        status: 'needs_clarification',
        reason: 'The search did not add new evidence at a newer source revision.',
        coverage: [...context.currentEvidence.coverage, ...batch.coverage],
      };
      return { ...completeState(), evidenceReferences: prior };
    }
    const combined = {
      items: [...context.currentEvidence.items, ...batch.items],
      coverage: [...context.currentEvidence.coverage, ...batch.coverage],
      conflicts: [...context.currentEvidence.conflicts, ...batch.conflicts],
    };
    if (!(await evidenceIsFresh(context, combined))) return completeState();
    context.currentEvidence = combined;
    if (toolStatus === 'completed') reportAcceptedSearch(context, combined);
    finishToolEvent(context, toolStatus, next);
    if (
      !owned &&
      requiresCompleteResearch(context.options, state) &&
      hasBlockingCoverage(
        combined,
        context.options.task.allowBoundedExternalEvidence,
        context.options.task.allowRankedLocalEvidence,
        context.options.task.allowPagedGeneratedArtifacts,
      ) &&
      !canContinueWithPartialEvidence(context.options.task, combined)
    ) {
      context.outcome = {
        status: 'needs_clarification',
        reason: 'The available evidence has gaps, conflicts, or truncation.',
        coverage: combined.coverage,
      };
      return { ...completeState(), evidenceReferences: referencesFromBatch(combined) };
    }
    return {
      phase: 'revised_response' as const,
      evidenceReferences: referencesFromBatch(combined),
      pendingOperation: undefined,
    };
  };
  return {
    prepareSearch: (state: WorkflowState) => prepareEvidenceSearch(context, state),
    executeSearch,
  };
}
