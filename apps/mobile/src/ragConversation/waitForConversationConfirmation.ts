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
