import { executionLimit } from './executionLimits';
import { revalidateOwnedInitialConsultedRead } from './ownedInitialConsultedRead';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { availableEvidenceTools } from './initialEvidenceSearch';
import { journaledEvidenceSearch } from './journaledEvidenceSearch';
import { canceled, completeState, emitToolEvent, operationKey, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { canReserveToolModelCall } from './evidenceToolModelBudget';
import type { BaseStore } from '@langchain/langgraph/web';
import { createLangChainEvidenceTool } from '../langchain/evidenceTool';
import type { EvidenceSearchReservation } from '../langchain/evidenceTool';
import type { EvidenceBatch, EvidenceSearchTool, ProviderStopObservation } from './contracts';

type PreparedSearchResult =
  | { readonly status: 'paused' }
  | { readonly status: 'result'; readonly batch: EvidenceBatch }
  | (Extract<EvidenceSearchReservation, { status: string }> & {
      readonly providerStop?: ProviderStopObservation;
    });

/** Closed gap token: no adapter error text or record content reaches the model. */
export const LOCAL_READ_UNAVAILABLE_GAP = 'local_read_unavailable';

function unavailableReadBatch(tool: EvidenceSearchTool, resultLimit: number): EvidenceBatch {
  return {
    items: [],
    coverage: [
      {
        sourceKind: tool.sourceKind,
        searchedSourceIds: [],
        gaps: [LOCAL_READ_UNAVAILABLE_GAP],
        truncated: false,
        resultLimit,
        returnedCount: 0,
        unavailable: true,
      },
    ],
    conflicts: [],
  };
}

/** Persist the full declared cost before entering the read-only adapter. A crash
 * during its delegated request stays an uncertain pending tool operation and cannot replay. */
export function prepareEvidenceSearch<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
) {
  if (context.signal.aborted) {
    canceled(context);
    return completeState();
  }
  const tool = availableEvidenceTools(context.options, state).find(
    (candidate) => candidate.id === state.selectedToolId,
  );
  if (
    !tool ||
    !context.researchInput ||
    state.toolCalls >= executionLimit(state.budget, 'maxToolCalls') ||
    evidenceSearchCapacity(state.budget, state.evidenceReferences.length) === 0 ||
    !canReserveToolModelCall(tool, state)
  ) {
    stop(context, 'The read-only evidence search could not be started.', 'budget_exceeded');
    return completeState();
  }
  return {
    phase: 'evidence_search' as const,
    modelCalls: state.modelCalls + (tool.additionalModelCalls ?? 0),
    toolCalls: state.toolCalls + 1,
    pendingOperation: {
      kind: 'tool' as const,
      operationKey: operationKey('tool', state.toolCalls + 1),
    },
  };
}

/** Invoke with host-only capabilities. The graph already checkpointed the shared cost;
 * consuming that reservation must not spend another tool or delegated-model slot. */
export async function invokePreparedEvidenceSearch<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  store?: BaseStore,
): Promise<PreparedSearchResult> {
  const pending = state.pendingOperation;
  const input = context.researchInput;
  if (pending?.kind !== 'tool' || !input) return { status: 'stale_evidence' };
  let searchedBatch: EvidenceBatch | undefined;
  let approvalPaused = false;
  const invocationTool: EvidenceSearchTool = {
    id: tool.id,
    description: tool.description,
    sourceKind: tool.sourceKind,
    execution: tool.execution,
    // The selection/restore path already applied parseInput to this exact owner.
    // Validate its normalized shape at the private invocation boundary as well.
    inputSchema: tool.normalizedInputSchema ?? tool.inputSchema,
    additionalModelCalls: tool.additionalModelCalls,
    // Preserve the domain receiver even when a service implements methods on its prototype.
    parseInput: (value) => tool.parseInput(value),
    search: async (request, runtime) => {
      let dispatched: ReturnType<typeof journaledEvidenceSearch>;
      try {
        dispatched = journaledEvidenceSearch(context, tool, request, runtime);
      } finally {
        // Emit only after entering the domain tool, including a synchronous dispatch error.
        context.activeToolEvent = {
          version: 1,
          operationRunId: state.operationRunId,
          callId: pending.operationKey,
          toolName: tool.id,
          order: state.toolCalls,
          status: 'started',
          inputSummary: { sourceKind: tool.sourceKind },
          sources: [],
        };
        emitToolEvent(context, context.activeToolEvent);
      }
      let outcome: Awaited<typeof dispatched>;
      try {
        outcome = await dispatched;
      } catch (error) {
        // A failed local read-only lookup is one missing source, not a failed
        // turn: report it as an empty, named, non-blocking gap so the responder
        // can still answer from its other evidence and say what it could not
        // read. Cancellation, external tools and every permission, consent or
        // budget status keep their existing stops.
        if (tool.execution !== 'local_read_only' || request.signal.aborted) throw error;
        searchedBatch = unavailableReadBatch(tool, request.resultLimit);
        return searchedBatch;
      }
      if ('status' in outcome && outcome.status === 'paused') {
        approvalPaused = true;
        return { status: 'consent_required' };
      }
      if ('status' in outcome) return outcome;
      // Optional undefined fields are absent in JSON. Retain insertion order for
      // existing range/reference comparisons and checkpoint restoration after validation.
      searchedBatch = JSON.parse(JSON.stringify(outcome)) as EvidenceBatch;
      return searchedBatch;
    },
  };
  const reservation = () => ({
    operationRunId: context.options.execution.operationRunId,
    operationKey: pending.operationKey,
    allowedScope: context.options.execution.allowedScope,
    // Each search remains paged; only legacy callers consume a shared item quota.
    resultLimit: evidenceSearchCapacity(state.budget, state.evidenceReferences.length),
    maxPayloadBytes: state.budget.maxPayloadBytes,
    executionLimits: state.budget.executionLimits,
  });
  const standardTool = createLangChainEvidenceTool(invocationTool, {
    signal: context.signal,
    timedOut: context.timedOut,
    reserveSearch: () =>
      context.options.task.stagedConsultedResult?.initialLocalRead
        ? revalidateOwnedInitialConsultedRead(context, state, tool).then((current) =>
            current ? reservation() : { status: 'stale_evidence' as const },
          )
        : reservation(),
    revalidateEvidence: (references, signal) =>
      context.options.revalidateEvidence(references, signal),
    store,
  });
  // Plain arguments keep native message conversion at its existing boundary. No graph
  // runnable config enters this private invocation, so query/evidence callbacks stay disabled.
  const result = JSON.parse(await standardTool.invoke(input)) as PreparedSearchResult;
  if (approvalPaused) return { status: 'paused' };
  // Only a successful standard invocation releases the exact JSON data it validated.
  // Its canonical transport ordering must not rewrite the graph's domain representation.
  if (result.status !== 'result') return result;
  return searchedBatch ? { status: 'result', batch: searchedBatch } : { status: 'invalid_output' };
}
