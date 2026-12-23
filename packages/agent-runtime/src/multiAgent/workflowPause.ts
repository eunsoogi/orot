import { isVerifiedPendingActionRecovery } from './pendingActionRecoveryOptions';
import { isGraphDrained, RunControl, type Runtime } from '@langchain/langgraph/web';
import type { MultiAgentCheckpointState, MultiAgentWorkflowOptions } from './contracts';
import type { RuntimeContext } from './runtimeContext';
import { checkpointFromState, type WorkflowState } from './state';
import { preparePrivateOperationContext } from './workflowPrivateContext';
import { completeState, stop } from './runtimeContext';
import { isAuthorizationPaused } from './journaledModelCall';
import { observeUntilAbort } from './operationObservation';
import { resumeState } from './workflowSupport';

/** One controller per attempt. A request drains only after a verified safe node boundary.
 * A wait whose state cannot be saved is not interrupted: it stays open in the running app, and
 * nothing after it starts until `awaitReturn` reports that the app can work again. */
export class MultiAgentPauseController {
  constructor(private readonly awaitReturn?: () => Promise<boolean>) {}
  readonly control = new RunControl();
  /** Whether a later run could continue the wait of the current step. */
  savableWait = true;
  private returning?: Promise<void>;
  private requested = false;
  private deferredNativeToolDrain = false;
  private provedCooperativePause = false;

  get pauseReason(): 'background-paused' | undefined {
    return this.provedCooperativePause ? 'background-paused' : undefined;
  }

  /** The protected next model boundary was reached before any approval work began. */
  confirmCooperativePostToolPause(): boolean {
    if (!this.deferredNativeToolDrain) return false;
    this.provedCooperativePause = true;
    return true;
  }
  /** The caller proved a decision-free wait; only a requested OS drain records a pause. */
  confirmCooperativeDecisionFreeWait(): void {
    if (this.requested) this.provedCooperativePause = true;
  }
  private approvalWaits = new Set<AbortController>();

  private get staysOpen(): boolean {
    return !this.savableWait && this.awaitReturn !== undefined;
  }

  requestPause(): void {
    // The app is still away from the last request; its return answers both.
    if (this.returning) return;
    this.requested = true;
    if (!this.staysOpen) this.interruptWaits();
    else if (this.approvalWaits.size) this.untilReturn();
  }

  private interruptWaits(): void {
    for (const waiting of this.approvalWaits) waiting.abort();
  }

  private untilReturn(): Promise<void> {
    this.returning ??= (this.awaitReturn?.() ?? Promise.resolve(false))
      .catch(() => false)
      .then((returned) => {
        this.returning = undefined;
        if (!returned) return this.interruptWaits();
        this.requested = false;
        this.deferredNativeToolDrain = false;
      });
    return this.returning;
  }

  /** Only approval waits are interruptible; an already-dispatched operation is never aborted here. */
  approvalSignal(parent: AbortSignal) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    parent.addEventListener('abort', onAbort, { once: true });
    this.approvalWaits.add(controller);
    if (parent.aborted || (this.requested && !this.staysOpen)) controller.abort();
    return {
      signal: controller.signal,
      /** Holds a wait that stays open while the app is away. */
      returned: async () => {
        while (this.requested && this.staysOpen && !controller.signal.aborted)
          await observeUntilAbort(this.untilReturn(), controller.signal);
      },
      finishApproval: () => this.approvalWaits.delete(controller),
      dispose: () => {
        this.approvalWaits.delete(controller);
        parent.removeEventListener('abort', onAbort);
      },
    };
  }

  /** Never clear an uncertain pending operation just to make a checkpoint resumable.
   * True only when the graph stops here with a checkpoint that a later run can continue. */
  boundary<TResult>(state: WorkflowState, context: RuntimeContext<TResult>): boolean {
    // Continue only as far as the next protected model authorization boundary; the
    // plain post-tool checkpoint cannot carry the exact private tool-message pair.
    if (
      this.requested &&
      state.phase === 'revised_response' &&
      !state.awaitingAuthorization &&
      context.options.operationJournal?.loadPrepared &&
      context.nativeToolMessages?.length
    ) {
      this.deferredNativeToolDrain = true;
      return false;
    }
    if (!this.requested || !context.options.checkpointer || !resumeState(state, context.options))
      return false;
    this.control.requestDrain('background-pause');
    return true;
  }
}

/** `awaitReturn` resolves to true once the app is in front again and may continue its work.
 * Without it, or after false, a wait that cannot be saved ends the answer. */
export function createMultiAgentPauseController(
  awaitReturn?: () => Promise<boolean>,
): MultiAgentPauseController {
  return new MultiAgentPauseController(awaitReturn);
}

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
      if (context.pause)
        context.pause.savableWait =
          !pending ||
          resumeState(
            {
              ...state,
              pendingOperation: undefined,
              awaitingAuthorization: pending.operationKey,
            },
            context.options,
          ) !== undefined;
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
      const drains = context.pause?.boundary({ ...state, ...update }, context);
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
    if (!isGraphDrained(error) || !context.pause || context.signal.aborted) throw error;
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
