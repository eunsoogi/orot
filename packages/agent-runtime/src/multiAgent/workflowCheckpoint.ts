import { publishResult } from './workflowResultPublication';
import { bindDeferredRecoveryEvidence } from './pendingActionRecoveryOptions';
import type {
  MultiAgentCheckpointState,
  MultiAgentInvocation,
  MultiAgentWorkflowOptions,
  MultiAgentRunResult,
} from './contracts';
import { observeUntilAbort } from './modelCall';
import { deferEvidenceAdapter } from './evidenceModelCall';
import { canceled, stop } from './runtimeContext';
import type { RuntimeContext } from './runtimeContext';
import { checkpointFromState, nonResumableCheckpoint } from './state';
import type { WorkflowState } from './state';
import { failureResult, publicResult, restoreRunEvidence, resumeState } from './workflowSupport';
export type PersistedGraphResume<TResult> =
  | { status: 'fresh' }
  | { status: 'cancelled' }
  | { status: 'not_resumable'; reason: string; state: WorkflowState }
  | {
      status: 'resumed';
      state: WorkflowState;
      evidence: MultiAgentWorkflowOptions<TResult>['initialEvidence'];
    };

export { withCheckpointThreadLock, type CheckpointThreadLockResult } from './checkpointThreadLock';

/** Refuses caller-supplied selectors that could make inspection and invocation read different snapshots. */
export function hasExplicitCheckpointSelector(config: MultiAgentInvocation['config']): boolean {
  const configurable = config?.configurable as Record<string, unknown> | undefined;
  return configurable?.checkpoint_id != null || configurable?.checkpoint_map != null;
}

/** Defers evidence adapters so cancellation can stop local storage or network access before dispatch. */
export function withDeferredEvidenceAdapters<TResult>(
  options: MultiAgentWorkflowOptions<TResult>,
): MultiAgentWorkflowOptions<TResult> {
  return bindDeferredRecoveryEvidence(options, {
    ...options,
    restoreEvidenceBatches: options.restoreEvidenceBatches
      ? (references, signal) =>
          deferEvidenceAdapter(signal, () => options.restoreEvidenceBatches!(references, signal))
      : undefined,
    restoreEvidence: options.restoreEvidence
      ? (references, signal) =>
          deferEvidenceAdapter(signal, () => options.restoreEvidence!(references, signal))
      : undefined,
  });
}

/** Reopens a saved graph only from a safe checkpoint shape. */
export async function loadPersistedGraphResume<TResult>(
  options: MultiAgentWorkflowOptions<TResult>,
  readSnapshot: () => Promise<{ values: unknown }>,
  state: WorkflowState,
  signal: AbortSignal,
  hasManualResume: boolean,
): Promise<PersistedGraphResume<TResult>> {
  if (signal.aborted) return { status: 'cancelled' };
  const read = await observeUntilAbort(deferEvidenceAdapter(signal, readSnapshot), signal);
  if (read.kind === 'cancelled' || signal.aborted) return { status: 'cancelled' };
  if (read.kind === 'error') throw new Error('Checkpoint state could not be read.');

  const values = read.value.values;
  const hasSavedState =
    values !== undefined &&
    (values === null ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.keys(values).length > 0);
  if (!hasSavedState) return { status: 'fresh' };
  if (hasManualResume || options.task.retireStagedNativeCallback) {
    return {
      status: 'not_resumable',
      reason: options.task.retireStagedNativeCallback
        ? 'Native tool producer settlement cannot be verified; start a fresh analysis.'
        : 'A checkpoint already exists for this thread; use a fresh thread identifier.',
      state,
    };
  }
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    return {
      status: 'not_resumable',
      reason: 'The saved run cannot be safely resumed; start a fresh run.',
      state,
    };
  }

  const savedState = resumeState(values as MultiAgentCheckpointState, options);
  if (!savedState) {
    return {
      status: 'not_resumable',
      reason: 'The saved run cannot be safely resumed; start a fresh run.',
      state,
    };
  }
  const restored = await restoreRunEvidence(
    withDeferredEvidenceAdapters(options),
    savedState,
    signal,
  );
  if (!restored) {
    if (signal.aborted) return { status: 'cancelled' };
    return {
      status: 'not_resumable',
      reason: 'Saved evidence could not be restored.',
      state: savedState,
    };
  }
  return { status: 'resumed', state: savedState, evidence: restored };
}

async function preservePendingCancellation<TResult>(
  operation: Promise<unknown>,
  context: RuntimeContext<TResult>,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    operation.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 0);
    }),
  ]);
  if (timer) clearTimeout(timer);
  canceled(context, 'underlying_call_unconfirmed');
}
/** Completes a durable graph call and publishes its validated result. */
export async function invokeWorkflowGraph<TResult>(
  invoke: (input: WorkflowState | null) => Promise<WorkflowState>,
  input: WorkflowState | null,
  failureState: WorkflowState,
  context: RuntimeContext<TResult>,
): Promise<MultiAgentRunResult<TResult>> {
  if (context.signal.aborted) {
    canceled(context);
    return failureResult(context.outcome!, nonResumableCheckpoint(failureState));
  }
  const operation = invoke(input);
  const result = await observeUntilAbort(operation, context.signal);
  if (result.kind === 'cancelled') {
    await preservePendingCancellation(operation, context);
    return failureResult(context.outcome!, nonResumableCheckpoint(failureState));
  }
  if (result.kind === 'error') throw new Error('The workflow invocation failed.');
  if (context.signal.aborted) {
    canceled(context, 'underlying_call_unconfirmed');
    return failureResult(context.outcome!, nonResumableCheckpoint(failureState));
  }

  const finalState = result.value;
  if (context.pausedCheckpoint)
    return {
      status: 'paused',
      checkpoint: context.pausedCheckpoint,
      pauseReason: context.pause?.pauseReason,
    };
  if (!context.outcome)
    stop(context, 'The workflow ended without a validated result.', 'invalid_output');
  await publishResult(context);
  return publicResult(
    context.outcome!,
    context.currentEvidence.coverage,
    checkpointFromState(finalState),
  );
}
