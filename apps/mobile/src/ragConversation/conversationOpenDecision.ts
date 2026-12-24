import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { ConversationLifetimeEntry } from './conversationLifetimeEntry';
import { renewConversationLifetimeLease } from './conversationLifetimeLeaseAdoption';

/** Resolves to true once the app is in front and its protected data can be read. */
function appReturned(
  execution: ConversationExecutionAdapter,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise(resolve => {
    let unsubscribe = () => {};
    const finish = (returned: boolean) => {
      unsubscribe();
      signal.removeEventListener('abort', aborted);
      resolve(returned);
    };
    const aborted = () => finish(false);
    const active = () => execution.currentPhase?.() === 'active';
    const check = () => {
      if (!active()) return;
      execution.protectedDataAvailable().then(
        available => {
          if (available !== false && active()) finish(true);
        },
        () => {}, // The next event checks again.
      );
    };
    signal.addEventListener('abort', aborted, { once: true });
    unsubscribe = execution.subscribe(check);
    if (signal.aborted) finish(false);
    else check();
  });
}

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
    if (!(await appReturned(execution, entry.controller.signal))) return false;
    if (!current()) return false;
    await renewConversationLifetimeLease(entry, entries, input);
    // The person can leave again while iOS answers.
    if (current() && execution.currentPhase?.() === 'active') return true;
  }
  return false;
}
