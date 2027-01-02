import type { ConversationExecutionAdapter } from './conversationExecutionLease';

const inFront = (execution: ConversationExecutionAdapter) =>
  execution.currentPhase?.() === 'active';

/** Only a clear answer from iOS counts. An unknown state or a failed check is
 * treated like a locked device. */
export async function protectedDataReadable(
  execution: ConversationExecutionAdapter,
): Promise<boolean> {
  try {
    return (await execution.protectedDataAvailable()) === true;
  } catch {
    return false;
  }
}

/** Resolves to true once the app is in front and `ready` agrees, and to false
 * when `signal` ends the wait. It uses no timer: every event of the app or of
 * the device lock checks again. */
export function appReturned(
  execution: ConversationExecutionAdapter,
  signal: AbortSignal,
  ready: (
    execution: ConversationExecutionAdapter,
  ) => Promise<boolean> = protectedDataReadable,
): Promise<boolean> {
  return new Promise(resolve => {
    let unsubscribe = () => {};
    const finish = (returned: boolean) => {
      unsubscribe();
      signal.removeEventListener('abort', aborted);
      resolve(returned);
    };
    const aborted = () => finish(false);
    const check = () => {
      if (!inFront(execution)) return;
      ready(execution).then(
        available => {
          if (available && inFront(execution)) finish(true);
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
