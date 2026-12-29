import { appReturned } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { ConversationLifetimeEntry } from './conversationLifetimeEntry';
import { renewConversationLifetimeLease } from './conversationLifetimeLeaseAdoption';

/** The decision itself writes nothing, so only a clear lock keeps it waiting. */
const notLocked = async (execution: ConversationExecutionAdapter) =>
  (await execution.protectedDataAvailable()) !== false;

/** A decision that cannot be saved stays open while the person is away. The request gives up its
 * execution time, so neither a lock nor an expired lease can end it, and asks for new time on
 * return. Only stopping or replacing the request ends the wait. */
export async function keepConversationDecisionOpen(
  entry: ConversationLifetimeEntry | undefined,
  entries: Map<number, ConversationLifetimeEntry>,
  input: Parameters<typeof renewConversationLifetimeLease>[2],
): Promise<boolean> {
  const { execution } = input;
  if (!entry || !execution) return false;
  const current = () =>
    entries.get(entry.id) === entry &&
    !entry.status &&
    !entry.controller.signal.aborted;
  const release = () => {
    entry.release?.();
    entry.release = undefined;
  };
  while (current()) {
    release();
    if (!(await appReturned(execution, entry.controller.signal, notLocked)))
      return false;
    if (!current()) return false;
    await renewConversationLifetimeLease(entry, entries, input);
    // The person can leave again while iOS answers.
    if (current() && execution.currentPhase?.() === 'active') return true;
  }
  return false;
}
