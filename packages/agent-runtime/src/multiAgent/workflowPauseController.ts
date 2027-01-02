import { RunControl } from '@langchain/langgraph/web';
import type { RuntimeContext } from './runtimeContext';
import type { WorkflowState } from './state';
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
  private deciding?: Promise<void>;
  private recoveryCheck?: () => Promise<boolean>;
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

  /** The original journal checks current durable eligibility before interrupting a live wait. */
  setRecoveryCheck(check?: () => Promise<boolean>) {
    this.recoveryCheck = check;
  }

  requestPause(): void {
    if (this.returning || this.deciding) return;
    this.requested = true;
    const check = this.recoveryCheck;
    if (!check) {
      this.applyPause();
      return;
    }
    this.deciding = Promise.resolve()
      .then(check)
      .catch(() => false)
      .then((recoverable) => {
        if (!recoverable) this.savableWait = false;
        this.deciding = undefined;
        this.applyPause();
      });
  }

  private applyPause() {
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
    if (parent.aborted || (this.requested && !this.deciding && !this.staysOpen)) controller.abort();
    return {
      signal: controller.signal,
      /** Holds a wait that stays open while the app is away. */
      returned: async () => {
        if (this.deciding) await observeUntilAbort(this.deciding, controller.signal);
        if (this.requested && !this.staysOpen) controller.abort();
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
