import { canonicalJson } from './protocol';
import { executionLimit } from './executionLimits';
import { revalidateOwnedInitialConsultedRead } from './ownedInitialConsultedRead';
import { evidenceSearchCapacity } from './evidenceCapacity';
import { availableEvidenceTools } from './initialEvidenceSearch';
import { journaledEvidenceSearch, journalsEvidenceSearch } from './journaledEvidenceSearch';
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

/** Closed gap tokens: no adapter error text or record content reaches the model. */
export const LOCAL_READ_UNAVAILABLE_GAP = 'local_read_unavailable';
export const EXTERNAL_READ_UNAVAILABLE_GAP = 'external_read_unavailable';

/** Thrown by an external adapter only after its provider settled with an explicit failure.
 * Unknown dispatch, consent, provenance and storage errors must never use this cause. */
export class ExternalReadFailedError extends Error {}

function unavailableReadBatch(tool: EvidenceSearchTool, resultLimit: number): EvidenceBatch {
  const gap =
    tool.execution === 'external_read_only'
      ? EXTERNAL_READ_UNAVAILABLE_GAP
      : LOCAL_READ_UNAVAILABLE_GAP;
  return {
    items: [],
    coverage: [
      {
        sourceKind: tool.sourceKind,
        searchedSourceIds: [],
        gaps: [gap],
        truncated: false,
        resultLimit,
        returnedCount: 0,
        unavailable: true,
      },
    ],
    conflicts: [],
  };
}

/** An optional external read may become a closed gap. An initial search runs before local
 * reads, so only a settled provider failure qualifies there; an unknown outcome also stays
 * terminal once its dispatch is journaled, because it can neither complete nor replay. */
function optionalExternalGap<TResult>(
  context: RuntimeContext<TResult>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  resultLimit: number,
  error: unknown,
): EvidenceBatch | undefined {
  const allowed = context.options.task.allowOptionalExternalFallback;
  if (
    tool.execution !== 'external_read_only' ||
    !(typeof allowed === 'function' ? allowed(tool.id) : allowed)
  )
    return undefined;
  const loaded = context.currentEvidence.items.length > 0;
  const permitted =
    error instanceof ExternalReadFailedError
      ? loaded || state.initialSearchStatus === 'pending'
      : loaded && !journalsEvidenceSearch(context, tool);
  return permitted ? unavailableReadBatch(tool, resultLimit) : undefined;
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
  authority: { signal: AbortSignal; current(): boolean } = {
    signal: context.signal,
    current: () => true,
  },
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
    // Revalidate the canonical shape already parsed by this exact owner on selection or restore.
    inputSchema: tool.normalizedInputSchema ?? tool.inputSchema,
    additionalModelCalls: tool.additionalModelCalls,
    // Preserve the domain receiver even when a service implements methods on its prototype.
    parseInput: (value) => tool.parseInput(value),
    search: async (request, runtime) => {
      if (!authority.current()) return { status: 'consent_required' as const };
      let dispatched: ReturnType<typeof journaledEvidenceSearch>;
      try {
        dispatched = journaledEvidenceSearch(context, tool, request, runtime, (error) =>
          optionalExternalGap(context, state, tool, request.resultLimit, error),
        );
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
        // A failed local read-only lookup, or a permitted optional external read, is one
        // missing source rather than a failed turn: report an empty, named, non-blocking
        // gap so the responder can answer from remaining evidence and state the limitation.
        // Cancellation, permission, consent and budget stops remain untouched.
        const gap =
          tool.execution === 'local_read_only'
            ? unavailableReadBatch(tool, request.resultLimit)
            : optionalExternalGap(context, state, tool, request.resultLimit, error);
        if (!gap || request.signal.aborted) throw error;
        searchedBatch = gap;
        return searchedBatch;
      }
      if ('status' in outcome && outcome.status === 'paused') {
        approvalPaused = true;
        return { status: 'consent_required' };
      }
      if ('status' in outcome) return outcome;
      if (
        outcome.readMetadata !== undefined &&
        (tool.execution !== 'local_read_only' ||
          !context.pendingNativeToolCallId ||
          !validReadMetadata(outcome.readMetadata))
      )
        return { status: 'consent_required' };
      // Optional undefined fields are absent in JSON. Retain insertion order for
      // existing range/reference comparisons and checkpoint restoration after validation.
      searchedBatch = JSON.parse(
        JSON.stringify(outcome, (key, value) =>
          // Only a task that stops on progress reads this marker.
          key === 'noNewFindings' && !context.options.task.nativeEvidenceProgress
            ? undefined
            : value,
        ),
      ) as EvidenceBatch;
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
    signal: authority.signal,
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
  if (!authority.current()) return { status: 'consent_required' };
  if (approvalPaused) return { status: 'paused' };
  // Only a successful standard invocation releases the exact JSON data it validated.
  // Its canonical transport ordering must not rewrite the graph's domain representation.
  if (result.status !== 'result') return result;
  if (!searchedBatch) return { status: 'invalid_output' };
  const retained = context.options.retainCheckedEvidenceBatch?.(
    pending.operationKey,
    searchedBatch,
  );
  if (retained && canonicalJson(retained) !== canonicalJson(searchedBatch))
    return { status: 'invalid_output' };
  return { status: 'result', batch: retained ?? searchedBatch };
}

function validReadMetadata(value: unknown): boolean {
  const valid = (item: unknown): boolean => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (Array.isArray(item)) return item.every(valid);
    if (item && typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype)
      return Object.values(item).every(valid);
    return false;
  };
  return !!value && typeof value === 'object' && !Array.isArray(value) && valid(value);
}
