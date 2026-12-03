import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { ConversationLifetimeEntry } from './conversationLifetimeEntry';

export function bindContinuedTextOwner(
  controller: AbortController,
  owners: WeakMap<AbortController, ConversationLifetimeEntry>,
  entries: ReadonlyMap<number, ConversationLifetimeEntry>,
  execution?: ConversationExecutionAdapter,
) {
  if (!execution?.isContinuedWorkCurrent || execution.bridgeAvailable !== true)
    return;
  const entry = owners.get(controller);
  const exact = entry?.executionId;
  const current = () =>
    !!entry &&
    entries.get(entry.id) === entry &&
    owners.get(controller) === entry &&
    entry.executionId === exact &&
    entry.continuedGranted === exact &&
    entry.release?.admitted === true &&
    !entry.waitingForDecision &&
    !entry.status &&
    !controller.signal.aborted;
  return {
    current,
    async confirm() {
      try {
        return (
          !!exact &&
          current() &&
          (await execution?.isContinuedWorkCurrent?.(exact)) === true &&
          current()
        );
      } catch {
        return false;
      }
    },
  };
}
