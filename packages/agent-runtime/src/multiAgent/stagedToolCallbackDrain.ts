import { readLiveScoutGrant } from './modelToolOffers';
import { availableEvidenceTools } from './initialEvidenceSearch';
import { ToolMessage } from '@langchain/core/messages';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { referencesFromBatch } from './evidence';
import { revalidateCurrentEvidence } from './modelCallFreshness';
import { canonicalJson } from './protocol';
import { canceled, stop, type RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { observeUntilAbort } from './operationObservation';
import { ownedConsultedResearchInProgress } from './ownedInitialConsultedRead';
import { lastCheckedUnchangedCall, reusesPriorUnchangedReceipt } from './checkedNativeReadScope';

type Callback = {
  readonly response: LanguageModelResponse;
  readonly callId: string;
  readonly toolId: string;
  readonly toolCalls: number;
  readonly external: boolean;
  readonly reused?: true;
  draining?: Promise<boolean>;
};
const pending = new WeakMap<object, Callback>();
const settledToolOrdinal = new WeakMap<object, number>();

/** Only a live matched and drained producer can authorize immediate synthesis. */
export function isStagedToolCallbackDrained<T>(context: RuntimeContext<T>, state: WorkflowState) {
  return (
    context.options.task.retireStagedNativeCallback === true &&
    !context.pendingNativeToolCallId &&
    !pending.has(context) &&
    settledToolOrdinal.get(context) === state.toolCalls
  );
}

/** A compact final after an unchanged observation may retire only the
 * staged required read that this invocation already admitted and settled. */
export function hasMatchedPendingStagedToolCallback<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
) {
  const callback = pending.get(context);
  return callback !== undefined && matchesStagedToolCallback(context, state, callback);
}

function matchesStagedToolCallback<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  callback: Callback,
) {
  const last = context.nativeToolMessages?.at(-1);
  return Boolean(
    context.options.task.retireStagedNativeCallback === true &&
    !context.pendingNativeToolCallId &&
    state.toolCalls === callback.toolCalls + (callback.reused ? 0 : 1) &&
    state.selectedToolId === callback.toolId &&
    last &&
    ToolMessage.isInstance(last) &&
    last.tool_call_id === callback.callId,
  );
}

/** An ephemeral original response can own a producer; reconstructed provider
 * output can never claim one. Only a successfully admitted read arms it. */
export function rememberStagedToolCallback<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  response: LanguageModelResponse,
  admitted: Partial<WorkflowState> | undefined,
) {
  if (!context.options.task.retireStagedNativeCallback) return;
  const reused =
    admitted?.phase === 'revised_response' &&
    context.finalizeAfterUnchangedRead &&
    !!context.nativeToolMessages &&
    reusesPriorUnchangedReceipt(
      context,
      context.nativeToolMessages,
      context.checkedNativeObservations ?? [],
    );
  if (admitted?.phase !== 'evidence_search' && !reused) return;
  const [call] = response.toolCalls;
  const tool = availableEvidenceTools(context.options, state).find((t) => t.id === call?.name);
  if (
    response.toolCalls.length === 1 &&
    call?.id &&
    call.id ===
      (reused
        ? lastCheckedUnchangedCall(context.nativeToolMessages)?.id
        : context.pendingNativeToolCallId) &&
    admitted.selectedToolId === call.name &&
    tool
  )
    pending.set(context, {
      response,
      callId: call.id,
      toolId: call.name,
      toolCalls: state.toolCalls,
      external: tool.execution === 'external_read_only',
      ...(reused && { reused: true as const }),
    });
}

/** Keep the validated graph evidence unchanged. Only retire the obsolete exact
 * callback, after the search produced its real LangChain ToolMessage. */
export async function drainStagedToolCallback<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
): Promise<boolean> {
  if (!context.options.task.retireStagedNativeCallback) return true;
  const failed = () => {
    stop(context, 'The previous staged read did not release its native producer.', 'unavailable');
    return false;
  };
  const callback = pending.get(context);
  if (!callback) {
    // The one owned tool slot did not create a native producer to drain.
    const localOnlyOrdinal = ownedConsultedResearchInProgress(context) ? 1 : 0;
    return state.toolCalls === (settledToolOrdinal.get(context) ?? localOnlyOrdinal) || failed();
  }
  const drain = async () => {
    if (context.signal.aborted) {
      canceled(context, 'not_started');
      return false;
    }
    if (!matchesStagedToolCallback(context, state, callback)) return failed();
    const referenceKey = () => canonicalJson(referencesFromBatch(context.currentEvidence));
    const references = referenceKey();
    if (!(await revalidateCurrentEvidence(context, 'not_started'))) return false;
    // Exact returned ToolMessage proves the original search passed its own
    // per-query authorization. If the route has an enduring recipient grant,
    // reprove that same offer-time witness, not a newly substituted grant.
    const currentGrant = readLiveScoutGrant(callback.response);
    const externalCurrent = () => {
      if (!callback.external || !context.options.refreshExternalToolOffers) return true;
      try {
        if (currentGrant?.() === true) return true;
      } catch {
        // A broken observation cannot keep a revoked offer current.
      }
      stop(context, 'The external read permission is no longer current.', 'consent_required');
      return false;
    };
    if (!externalCurrent()) return false;
    const retire = context.options.provider.retireToolCallback;
    if (!retire) return failed();
    const outcome = await observeUntilAbort(
      Promise.resolve().then(() =>
        context.signal.aborted
          ? 'unverified'
          : retire.call(context.options.provider, callback.response, callback.callId),
      ),
      context.signal,
    );
    if (outcome.kind === 'cancelled' || context.signal.aborted) {
      canceled(context, 'not_started');
      return false;
    }
    if (outcome.kind !== 'value' || outcome.value !== 'drained') return failed();
    if (referenceKey() !== references) {
      stop(context, 'Evidence changed while the native read was being closed.', 'stale_evidence');
      return false;
    }
    return (await revalidateCurrentEvidence(context, 'not_started')) && externalCurrent();
  };
  const settled = await (callback.draining ??= drain());
  if (settled && pending.get(context) === callback) {
    settledToolOrdinal.set(context, state.toolCalls);
    pending.delete(context);
  }
  return settled;
}
