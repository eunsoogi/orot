import type {
  ConversationLifetimeEntry,
  StopStatus,
} from './conversationLifetimeEntry';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import { ReturnedTypedRequestRetirementUnresolved } from './conversationStoredTypedCheckpoint';

/** Revoke continued execution immediately, but retain the ordinary lease until durable cleanup settles. */
export function interruptConversationLifetime(
  entry: ConversationLifetimeEntry,
  status: StopStatus,
  erase: boolean,
  execution: ConversationExecutionAdapter | undefined,
  reportFenceFailure: () => void,
  atomicHide = false,
) {
  entry.status = status;
  entry.backgroundStatus?.close();
  if (status === 'cancelled') entry.diagnose('user-stop', 'user-stopped');
  try {
    // Native false finishes continued work unsuccessfully, not as a completed answer.
    // It does not release the short storage lease or claim remote abort acknowledgement.
    execution?.work?.(entry.executionId, false);
  } catch {
    // A missing/broken optional bridge must not prevent provider abort or the protected fence.
  }
  if (atomicHide) return;
  // Stop keeps submitted input. Only destructive abandonment erases it, after the initial row exists.
  entry.fence = (async () => {
    await entry.start?.catch(() => {});
    await entry.turn.interruptRequest(
      erase ? 'cancelled' : 'interrupted',
      entry.interruptionReason ??
        (status === 'cancelled' ? 'user-stopped' : 'provider-failed'),
    );
  })().catch(error => {
    // The exact returned-input owner preserves the not-sent notice and blocks
    // a same-composer retry until its storage retirement is proved. Do not
    // replace that notice with the unrelated failed-answer message.
    if (!(error instanceof ReturnedTypedRequestRetirementUnresolved))
      reportFenceFailure();
  });
}

/** Synchronous stop for the exact operation that owns durable atomic Hide. */
export function stopConversationForOwnedHide(
  entry: ConversationLifetimeEntry | undefined,
  turn: ConversationLifetimeEntry['turn'],
  execution: ConversationExecutionAdapter | undefined,
) {
  if (
    !entry ||
    entry.turn !== turn ||
    entry.status ||
    entry.controller.signal.aborted
  )
    return false;
  interruptConversationLifetime(
    entry,
    'cancelled',
    true,
    execution,
    () => {},
    true,
  );
  return true;
}
