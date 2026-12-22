import type { JsonObject, LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type {
  EvidenceBatch,
  EvidenceSearchOutcome,
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from './contracts';
import { executionLimit } from './executionLimits';
import { callModelWithEvidenceFreshness, deferEvidenceAdapter } from './modelCallFreshness';
import { nativeReportContext } from './nativeReportContext';
import { closeOwnedNativeToolHistory, nativeToolMessagesForRequest } from './nativeToolMessages';
import { observeUntilAbort } from './operationObservation';
import { canonicalJson } from './protocol';
import { canceled, reportProgress, stop, type RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
import { finishModelFailure } from './taskResponseCorrection';

export interface OwnedNativeReadContinuation {
  readonly format: NonNullable<LanguageModelRequest['responseFormat']>;
  readonly instruction: string;
  readonly data: JsonObject;
  readonly receipt: JsonObject;
  revalidate(signal: AbortSignal): Promise<boolean>;
  settle(
    response: LanguageModelResponse,
    signal: AbortSignal,
    checkedEvidence: EvidenceBatch,
  ): Promise<EvidenceSearchOutcome | undefined>;
}
export type PrepareOwnedNativeReadContinuation = (input: {
  readonly operationKey: string;
  readonly toolId: string;
  readonly input: JsonObject;
  readonly checkedBatch: EvidenceBatch;
  readonly signal: AbortSignal;
}) => Promise<OwnedNativeReadContinuation | { readonly status: 'stale_evidence' } | undefined>;

export function validOwnedNativeReadContinuation<T>(
  options: MultiAgentWorkflowOptions<T>,
): boolean {
  return (
    !options.prepareOwnedNativeReadContinuation ||
    (nativeReportContext(options.provider, options.execution)?.route === 'on-device' &&
      options.provider.capabilities.toolCalling &&
      options.provider.capabilities.structuredOutput &&
      !options.provider.stream &&
      !options.operationJournal &&
      !options.checkpointer &&
      !options.initialSearch &&
      !options.task.stagedNativeAnalysis &&
      !options.task.retireStagedNativeCallback &&
      options.task.initialNativeToolMode === 'auto' &&
      !options.task.requiredToolEvidenceKinds?.length &&
      !options.actions?.length)
  );
}

type Continuation = undefined | { readonly modelCalls: number; readonly batch?: EvidenceBatch };

/** The graph, never the evidence tool adapter, dispatches the closed native continuation. */
export async function runOwnedNativeReadContinuation<T>(
  context: RuntimeContext<T>,
  state: WorkflowState,
  tool: EvidenceSearchTool,
  batch: EvidenceBatch,
  input: JsonObject | undefined,
): Promise<Continuation> {
  const prepare = context.options.prepareOwnedNativeReadContinuation;
  const id = context.pendingNativeToolCallId;
  const operation = state.pendingOperation;
  if (
    !prepare ||
    !id ||
    !input ||
    operation?.kind !== 'tool' ||
    tool.execution !== 'local_read_only' ||
    batch.items.length ||
    batch.readMetadata !== undefined ||
    batch.conflicts.length ||
    batch.coverage.length !== 1 ||
    batch.coverage[0]?.unavailable ||
    batch.coverage[0]?.truncated
  )
    return;
  const { signal } = context;
  let modelCalls = state.modelCalls;
  const done = () => ({ modelCalls });
  const stale = () => {
    stop(context, 'The owned native read is no longer current.', 'stale_evidence');
    return done();
  };
  const invalid = () => {
    stop(context, 'The owned native read did not produce a valid selection.', 'invalid_output');
    return done();
  };
  const aborted = () => {
    canceled(
      context,
      modelCalls === state.modelCalls ? 'not_started' : 'underlying_call_unconfirmed',
    );
    return done();
  };
  const observe = <V>(work: () => Promise<V>) =>
    observeUntilAbort(deferEvidenceAdapter(signal, work), signal);
  const pending = () => {
    const last = nativeToolMessagesForRequest(context.nativeToolMessages).at(-1);
    if (
      context.pendingNativeToolCallId !== id ||
      last?.role !== 'assistant' ||
      last.toolCalls?.length !== 1
    )
      return;
    const call = last.toolCalls[0];
    return call?.id === id && call.name === tool.id ? call : undefined;
  };
  try {
    const raw = pending();
    if (!raw || !validOwnedNativeReadContinuation(context.options)) return invalid();
    const parsed = tool.parseInput(raw.arguments);
    if (!parsed || canonicalJson(parsed) !== canonicalJson(input)) return invalid();
    const stamp = canonicalJson(raw);
    const matched = () => {
      const active = pending();
      return active !== undefined && canonicalJson(active) === stamp;
    };
    const plan = await observe(() =>
      prepare({
        operationKey: operation.operationKey,
        toolId: tool.id,
        input,
        checkedBatch: batch,
        signal,
      }),
    );
    if (plan.kind === 'cancelled' || signal.aborted) return aborted();
    if (plan.kind !== 'value' || !matched()) return stale();
    if (plan.value === undefined) return;
    if ('status' in plan.value) return stale();
    const owned = plan.value;
    const before = await observe(() => owned.revalidate(signal));
    if (before.kind === 'cancelled' || signal.aborted) return aborted();
    if (before.kind !== 'value' || before.value !== true || !matched()) return stale();
    if (modelCalls + 1 >= executionLimit(state.budget, 'maxModelCalls')) {
      stop(context, 'The model call budget was exhausted.', 'budget_exceeded');
      return done();
    }
    const wire: LanguageModelRequest = {
      responseFormat: owned.format,
      messages: [
        { role: 'system', content: owned.instruction },
        { role: 'assistant', content: '', toolCalls: [raw] },
        { role: 'tool', toolCallId: id, result: owned.receipt },
        { role: 'user', content: JSON.stringify(owned.data) },
      ],
    };
    modelCalls++;
    reportProgress(context, { type: 'model_started', phase: 'revised_response' });
    const answer = await callModelWithEvidenceFreshness(context, wire);
    if (signal.aborted) return aborted();
    if (!answer) return context.outcome ? done() : invalid();
    if (answer.status !== 'response') {
      finishModelFailure(context, answer);
      return done();
    }
    if (
      answer.response.finishReason !== 'complete' ||
      answer.response.toolCalls.length ||
      !matched()
    )
      return invalid();
    const after = await observe(() => owned.revalidate(signal));
    if (after.kind === 'cancelled' || signal.aborted) return aborted();
    if (after.kind !== 'value' || after.value !== true || !matched()) return stale();
    const settled = await observe(() =>
      owned.settle(answer.response, signal, context.currentEvidence),
    );
    if (settled.kind === 'cancelled' || signal.aborted) return aborted();
    if (settled.kind !== 'value' || !settled.value || !matched()) return invalid();
    if ('status' in settled.value) {
      stop(
        context,
        'The owned native read could not be settled.',
        settled.value.status === 'consent_required' ? 'consent_required' : 'invalid_output',
      );
      return done();
    }
    context.nativeToolMessages = closeOwnedNativeToolHistory(context, context.nativeToolMessages);
    context.pendingNativeToolCallId = undefined;
    return { modelCalls, batch: settled.value };
  } catch {
    return signal.aborted ? aborted() : invalid();
  }
}
