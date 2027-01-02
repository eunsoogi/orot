import type { ConversationExecutionAdapter } from './conversationExecutionLease';

/** Keep the request pending until its own conversation can host the existing
 * confirmation. Stop or loss of the send owner never opens a later prompt. */
export function waitForConversationConfirmation(
  signal: AbortSignal,
  owns: () => boolean,
  current: () => boolean,
  subscribe: (check: () => void) => () => void,
): Promise<boolean> {
  return new Promise(resolve => {
    let unsubscribe = () => {};
    let settled = false;
    const abort = () => finish(false);
    signal.addEventListener('abort', abort, { once: true });
    unsubscribe = subscribe(check);
    if (settled) unsubscribe();
    else check();

    function finish(ready: boolean) {
      if (settled) return;
      settled = true;
      unsubscribe();
      signal.removeEventListener('abort', abort);
      resolve(ready);
    }

    function check() {
      if (signal.aborted || !owns()) finish(false);
      else if (current()) finish(true);
    }
  });
}

/** Retry waiting if a benign app or conversation transition occurs while the
 * pre-confirmation protection and owner checks are pending. Any abort, lock,
 * or ownership loss terminates the wait immediately. */
export async function waitAndVerifyConversationConfirmation(input: {
  readonly signal: AbortSignal;
  readonly execution: ConversationExecutionAdapter;
  readonly owns: () => boolean;
  readonly current: () => boolean;
  readonly subscribeStore: (check: () => void) => (() => void) | undefined;
  readonly verify: (
    alive: () => boolean,
    stillReady: () => boolean,
  ) => Promise<'ready' | 'retry' | 'failed'>;
}): Promise<boolean> {
  const { signal, execution, owns, current, subscribeStore, verify } = input;
  let locked = false;
  const stopLock = execution.subscribe(event => {
    if (event.kind === 'protectedData' && !event.available) locked = true;
  });
  const alive = () => !signal.aborted && !locked && owns();
  const readyNow = () => alive() && current();
  const subscribe = (check: () => void) => {
    const stopStore = subscribeStore(check);
    const stopNative = execution.subscribe(check);
    return () => {
      stopStore?.();
      stopNative();
    };
  };
  try {
    for (;;) {
      if (
        !(await waitForConversationConfirmation(
          signal,
          alive,
          readyNow,
          subscribe,
        ))
      )
        return false;
      let departed = false;
      const stopWatch = subscribe(() => {
        if (!current()) departed = true;
      });
      const stopPhase = execution.subscribe(event => {
        if (event.kind === 'phase') departed = true;
      });
      let outcome: 'ready' | 'retry' | 'failed';
      try {
        outcome = await verify(alive, () => !departed && current());
      } finally {
        stopWatch();
        stopPhase();
      }
      if (outcome === 'ready') return true;
      if (outcome === 'failed') return false;
    }
  } finally {
    stopLock();
  }
}
