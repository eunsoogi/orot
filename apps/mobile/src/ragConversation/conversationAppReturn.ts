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

/** Runs one local write only while the app is in front and its protected data
 * can be read. When the person leaves before the write is committed, nothing is
 * stored and the write starts again after the return. `write` must check the
 * fence that it receives until its commit. Any other failure ends the attempt. */
export async function writeInFront(input: {
  readonly execution?: ConversationExecutionAdapter;
  /** Ends the wait, for example when the owner of the write is dropped. */
  readonly signal: AbortSignal;
  /** Whether the write is still allowed, wherever the app is. */
  readonly current: () => boolean;
  readonly write: (fence: () => boolean) => Promise<boolean>;
}): Promise<boolean> {
  const { execution, signal, current, write } = input;
  if (!execution) return current() && write(current);
  let left = false;
  const unsubscribe = execution.subscribe(event => {
    if (
      event.kind === 'phase' ||
      (event.kind === 'protectedData' && !event.available)
    )
      left = true;
  });
  const fence = () =>
    !left && !signal.aborted && inFront(execution) && current();
  try {
    while (!signal.aborted && current()) {
      left = false;
      if (!(await appReturned(execution, signal))) return false;
      if (!fence()) continue;
      if (await write(fence).catch(() => false)) return true;
      if (!left && (await protectedDataReadable(execution)) && !left)
        return false;
    }
    return false;
  } finally {
    unsubscribe();
  }
}
