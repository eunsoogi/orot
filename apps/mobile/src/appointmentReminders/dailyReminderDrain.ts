/** Legacy callers without an app-entry arbiter retain their original immediate execution. */
export async function executeReminderWork(
  work: () => Promise<void>,
): Promise<void> {
  await work();
}

/** Serialize daily work independently; failed cleanup waits for a later lifecycle or route change. */
export function createDailyReminderDrain(input: {
  runNavigationAttempt?: (work: () => Promise<void>) => Promise<void>;
  cleanup: () => Promise<boolean>;
  restore: () => Promise<string>;
  shouldRestore?: () => Promise<boolean>;
  deliver: () => Promise<void | boolean>;
  onBusy: () => void;
  onClosed: () => void;
  onInitialResult?: (result: 'settled' | 'unavailable') => void;
}) {
  let queue = Promise.resolve();
  let restorePending = true;
  const work = async () => {
    let closed: boolean;
    try {
      closed = await input.cleanup();
    } catch {
      input.onInitialResult?.('unavailable');
      return;
    }
    if (closed) input.onClosed();
    // A new user tap takes priority over restoring a previously active destination.
    if ((await input.deliver()) === false) {
      input.onInitialResult?.('unavailable');
      return;
    }
    if (
      restorePending &&
      (!input.shouldRestore || (await input.shouldRestore()))
    ) {
      const result = await input.restore();
      if (result === 'busy') {
        input.onBusy();
        input.onInitialResult?.('unavailable');
        return;
      }
      if (result === 'deferred') {
        input.onInitialResult?.('unavailable');
        return;
      }
      restorePending = false;
    }
    input.onInitialResult?.('settled');
  };
  const attempt = input.runNavigationAttempt ?? executeReminderWork;
  return () => {
    queue = queue
      .then(() => attempt(work))
      .catch(() => input.onInitialResult?.('unavailable'));
    return queue;
  };
}
