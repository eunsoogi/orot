import { beginOwnedInitialConsultedRead } from './ownedInitialConsultedRead';
import { prepareInitialStagedLocalRead } from './initialStagedLocalRead';
import { createWorkflowRunControl, type WorkflowRunControl } from './workflowRunControl';
import { invokeWithPause } from './workflowPause';
import type { JsonValue } from '@orot/model-runtime';
import { normalizeThreadId } from '../checkpointConfig';
import type {
  MultiAgentInvocation,
  MultiAgentRunResult,
  MultiAgentWorkflowOptions,
} from './contracts';
import { referencesFromBatch, validateEvidenceBatch } from './evidence';
import { observeUntilAbort } from './modelCall';
import { deferEvidenceAdapter } from './modelCallFreshness';
import { canceled, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import { checkpointFromState, nonResumableCheckpoint } from './state';
import {
  failureResult,
  initialState,
  makeGraph,
  restoreRunEvidence,
  resumeState,
  validBudget,
  validIdentity,
} from './workflowSupport';
import {
  hasExplicitCheckpointSelector,
  invokeWorkflowGraph,
  loadPersistedGraphResume,
  withCheckpointThreadLock,
  withDeferredEvidenceAdapters,
} from './workflowCheckpoint';
// Coordinates validated graph runs and restores saved evidence only after source checks pass.
export function runMultiAgentWorkflow<TResult = JsonValue>(
  options: MultiAgentWorkflowOptions<TResult>,
  invocation: MultiAgentInvocation = {},
): Promise<MultiAgentRunResult<TResult>> {
  const threadId = normalizeThreadId(invocation.config?.configurable?.thread_id);
  if (options.checkpointer && threadId !== undefined) {
    if (!validIdentity(options) || !validBudget(options)) {
      return runMultiAgentWorkflowUnlocked(options, invocation);
    }
    const runControl = createWorkflowRunControl(
      invocation.signal,
      options.execution.budget.executionLimits === 'unbounded'
        ? null
        : options.execution.budget.timeoutMs,
    );
    return withCheckpointThreadLock(threadId, runControl.signal, () =>
      runMultiAgentWorkflowUnlocked(options, invocation, runControl),
    )
      .then((result) =>
        result.status === 'completed'
          ? result.value
          : runMultiAgentWorkflowUnlocked(options, invocation, runControl),
      )
      .finally(runControl.dispose);
  }
  return runMultiAgentWorkflowUnlocked(options, invocation);
}
async function runMultiAgentWorkflowUnlocked<TResult = JsonValue>(
  options: MultiAgentWorkflowOptions<TResult>,
  invocation: MultiAgentInvocation,
  suppliedRunControl?: WorkflowRunControl,
): Promise<MultiAgentRunResult<TResult>> {
  if (!validIdentity(options) || !validBudget(options)) {
    return {
      status: 'invalid_output',
      reason: 'The run configuration was invalid.',
      checkpoint: checkpointFromState(initialState(options)),
    };
  }
  if (
    options.task.retireStagedNativeCallback &&
    (invocation.resumeFrom ||
      options.execution.remoteProcessing ||
      options.initialSearch ||
      options.initialEvidence.items.some((item) => item.sourceKind === 'external_medical'))
  ) {
    return {
      status: 'stale_evidence',
      reason: 'Start a fresh local analysis without a retained native tool producer.',
      checkpoint: nonResumableCheckpoint(initialState(options)),
    };
  }
  if (
    options.checkpointer &&
    normalizeThreadId(invocation.config?.configurable?.thread_id) === undefined
  ) {
    return {
      status: 'invalid_output',
      reason: 'A checkpoint thread identifier is required.',
      checkpoint: checkpointFromState(initialState(options)),
    };
  }
  if (options.checkpointer && hasExplicitCheckpointSelector(invocation.config)) {
    // Caller selectors can make state validation and graph resume inspect different snapshots.
    return {
      status: 'stale_evidence',
      reason: 'A checkpoint selector cannot be used for a persisted run.',
      checkpoint: nonResumableCheckpoint(initialState(options)),
    };
  }
  const resumed = invocation.resumeFrom ? resumeState(invocation.resumeFrom, options) : undefined;
  if (invocation.resumeFrom && !resumed) {
    return {
      status: 'stale_evidence',
      reason: 'The saved run cannot be safely resumed; start a fresh run.',
      checkpoint: nonResumableCheckpoint(initialState(options)),
    };
  }
  let start = resumed ?? initialState(options);
  const ownsRunControl = suppliedRunControl === undefined;
  const runControl =
    suppliedRunControl ??
    createWorkflowRunControl(
      invocation.signal,
      options.execution.budget.executionLimits === 'unbounded'
        ? null
        : options.execution.budget.timeoutMs,
    );
  const context: RuntimeContext<TResult> = {
    options,
    pause: invocation.pause,
    signal: runControl.signal,
    timedOut: runControl.timedOut,
    onProgress: invocation.onProgress,
    onToolEvent: invocation.onToolEvent,
    onTaskStreamEvent: invocation.onTaskStreamEvent,
    onReviewedInitialToolOpening: invocation.onReviewedInitialToolOpening,
    onApprovalWait: invocation.onApprovalWait,
    onModelApprovalWait: invocation.onModelApprovalWait,
    beforeTaskStream: invocation.beforeTaskStream,
    beforeTaskInputChange: invocation.beforeTaskInputChange,
    currentEvidence: options.initialEvidence,
    researchInput: options.initialSearch?.input,
  };
  try {
    const graph = makeGraph(context, {
      checkpointer: options.checkpointer,
      store: options.store,
    });
    let persistedGraphResume = false;
    if (options.checkpointer) {
      // Checkpoint channel values hold references only; restore source content after validation.
      const persisted = await loadPersistedGraphResume(
        options,
        () => graph.getState(invocation.config!),
        start,
        runControl.signal,
        Boolean(invocation.resumeFrom),
      );
      if (persisted.status === 'cancelled') {
        canceled(context);
        return failureResult(context.outcome!, nonResumableCheckpoint(start));
      }
      if (persisted.status === 'stale') {
        stop(context, persisted.reason, 'stale_evidence');
        return failureResult(context.outcome!, nonResumableCheckpoint(persisted.state));
      }
      if (persisted.status === 'resumed') {
        start = persisted.state;
        context.currentEvidence = persisted.evidence;
        persistedGraphResume = true;
      }
    }

    if (invocation.resumeFrom) {
      const restored = await restoreRunEvidence(
        withDeferredEvidenceAdapters(options),
        start,
        runControl.signal,
      );
      if (!restored) {
        if (runControl.signal.aborted) canceled(context);
        else
          stop(
            context,
            'Saved evidence could not be restored at the same source revisions.',
            'stale_evidence',
          );
        return failureResult(context.outcome!, checkpointFromState(start));
      }
      context.currentEvidence = restored;
    } else if (!persistedGraphResume) {
      const invalid = validateEvidenceBatch(
        options.initialEvidence,
        options.execution.allowedScope,
        options.execution.budget,
      );
      if (invalid) {
        stop(context, invalid, 'invalid_output');
        return failureResult(context.outcome!, checkpointFromState(start));
      }
      const references = referencesFromBatch(options.initialEvidence);
      if (references.length > 0) {
        const freshness = await observeUntilAbort(
          deferEvidenceAdapter(runControl.signal, () =>
            options.revalidateEvidence(references, runControl.signal),
          ),
          runControl.signal,
        );
        if (freshness.kind === 'cancelled') canceled(context);
        else if (freshness.kind === 'error' || !freshness.value) {
          stop(context, 'Initial evidence was no longer current at run start.', 'stale_evidence');
        }
        if (context.outcome) return failureResult(context.outcome, checkpointFromState(start));
      }
    }

    if (!resumed && !persistedGraphResume && options.task.stagedConsultedResult?.initialLocalRead)
      start = beginOwnedInitialConsultedRead(context, start);
    else if (options.task.prepareStagedInitialLocalRead && !resumed && !persistedGraphResume)
      start = await prepareInitialStagedLocalRead(context, start);
    if (runControl.signal.aborted) canceled(context);
    else if (!context.outcome) {
      if (persistedGraphResume) context.pause?.boundary(start, context);
      return await invokeWorkflowGraph(
        (input) =>
          invokeWithPause(
            () =>
              graph.invoke(input, {
                ...invocation.config,
                // LangGraph counts graph steps independently of model/tool calls. This in-process
                // control is not part of the persisted execution identity or model payload.
                ...(options.execution.budget.executionLimits === 'unbounded'
                  ? { recursionLimit: Infinity }
                  : {}),
                durability: 'sync',
                control: context.pause?.control,
              }),
            () => graph.getState(invocation.config!),
            context,
          ),
        persistedGraphResume ? null : start,
        start,
        context,
      );
    }
    return failureResult(context.outcome!, nonResumableCheckpoint(start));
  } catch {
    if (runControl.signal.aborted) canceled(context, 'underlying_call_unconfirmed');
    else stop(context, 'The workflow could not complete safely.', 'unavailable');
    return failureResult(context.outcome!, nonResumableCheckpoint(start));
  } finally {
    if (ownsRunControl) runControl.dispose();
  }
}
