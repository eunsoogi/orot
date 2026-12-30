import { isVerifiedPendingActionRecovery } from './pendingActionRecoveryOptions';
import { isGraphDrained, type Runtime } from '@langchain/langgraph/web';
import type { MultiAgentCheckpointState, MultiAgentWorkflowOptions } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import { checkpointFromState, type WorkflowState } from './state';
import { preparePrivateOperationContext } from './workflowPrivateContext';
import { completeState, stop } from './runtimeContext';
import { isAuthorizationPaused } from './journaledModelCall';
import { resumeState } from './workflowSupport';

export {
  MultiAgentPauseController,
  createMultiAgentPauseController,
} from './workflowPauseController';

export interface MultiAgentPausedResult {
  readonly status: 'paused';
  readonly pauseReason?: 'background-paused';
  readonly checkpoint: MultiAgentCheckpointState;
}

/** The node has finished before the graph is allowed to drain and save its next task. */
export function pauseBoundaryWrapper<TResult>(context: RuntimeContext<TResult>) {
  return (
      node: (
        state: WorkflowState,
        runtime: Runtime,
      ) => Partial<WorkflowState> | Promise<Partial<WorkflowState>>,
    ) =>
    async (state: WorkflowState, runtime: Runtime): Promise<Partial<WorkflowState>> => {
      const pending =
        state.pendingOperation ??
        (state.awaitingAuthorization
          ? {
              kind: ['evidence_search', 'local_action'].includes(state.phase)
                ? ('tool' as const)
                : ('model' as const),
              operationKey: state.awaitingAuthorization,
            }
          : undefined);
      if (
        pending &&
        !(await preparePrivateOperationContext(
          context,
          isVerifiedPendingActionRecovery(context.options, state)
            ? { ...state, awaitingAuthorization: pending.operationKey }
            : state,
          pending.operationKey,
        ))
      ) {
        stop(context, 'Prepared operation context is no longer current.', 'stale_evidence');
        // Nothing is left to approve. A kept wait would send the graph back to this same step.
        return { ...completeState(), awaitingAuthorization: undefined };
      }
      const recovery = (await context.options.operationJournal?.refreshRecovery?.()) !== false;
      if (context.pause)
        context.pause.setRecoveryCheck(
          context.options.operationJournal?.refreshRecovery
            ? () => context.options.operationJournal!.refreshRecovery!()
            : undefined,
        );
      if (context.pause)
        context.pause.savableWait =
          recovery &&
          (!pending ||
            resumeState(
              {
                ...state,
                pendingOperation: undefined,
                awaitingAuthorization: pending.operationKey,
              },
              context.options,
            ) !== undefined);
      context.activeModelOperation =
        pending?.kind === 'model'
          ? { operationKey: pending.operationKey, callIndex: 0 }
          : undefined;
      let update: Partial<WorkflowState>;
      try {
        update = {
          awaitingAuthorization: undefined,
          ...(await node({ ...state, pendingOperation: pending }, runtime)),
        };
      } catch (error) {
        if (
          !isAuthorizationPaused(error) ||
          context.signal.aborted ||
          !(
            pending?.kind === 'model' ||
            (pending?.kind === 'tool' && state.phase === 'local_action')
          )
        )
          throw error;
        // The journal proved all previous calls completed and the current call has no dispatch intent.
        context.outcome = undefined;
        update = { pendingOperation: undefined, awaitingAuthorization: pending.operationKey };
      } finally {
        context.activeModelOperation = undefined;
      }
      const recoverable = (await context.options.operationJournal?.refreshRecovery?.()) !== false;
      if (context.pause && !recoverable) context.pause.savableWait = false;
      const drains = recoverable && context.pause?.boundary({ ...state, ...update }, context);
      if (update.awaitingAuthorization && !drains) {
        // Nothing new happened, so running this step again would interrupt it again at once, without
        // a limit. Its wait edge is only for a drained graph that a later run continues.
        stop(context, 'The interrupted decision cannot be saved for later.', 'unavailable');
        return { ...update, ...completeState(), awaitingAuthorization: undefined };
      }
      return update;
    };
}

/** A drain is not cancellation. Read the durable latest state; invalid snapshots still fail closed. */
export async function invokeWithPause<TResult>(
  invoke: () => Promise<WorkflowState>,
  read: () => Promise<{ values: unknown }>,
  context: RuntimeContext<TResult>,
): Promise<WorkflowState> {
  try {
    return await invoke();
  } catch (error) {
    if (
      !isGraphDrained(error) ||
      !context.pause ||
      context.signal.aborted ||
      (await context.options.operationJournal?.refreshRecovery?.()) === false
    )
      throw error;
    const snapshot = await read();
    const state = resumeState(snapshot.values as MultiAgentCheckpointState, context.options);
    if (!state || context.signal.aborted) throw error;
    context.pausedCheckpoint = checkpointFromState(state);
    return state;
  }
}

/** Structural/run-identity gate only. Resume still revalidates and restores source revisions. */
export function isMultiAgentCheckpointResumable<TResult>(
  value: unknown,
  options: MultiAgentWorkflowOptions<TResult>,
): value is MultiAgentCheckpointState {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    resumeState(value as MultiAgentCheckpointState, options),
  );
}
