type Clock = ReturnType<typeof setTimeout>;

/** Run one chart load without touching any peer's owner. Use an optional
 * bounded admission for external reads; database projections retain their own
 * secure transaction boundary. Timer expiry retires the attempt; callers
 * may offer Retry only with independently established dispatched authority. */
export async function executeHealthMetricRead<T>(
  owner: AbortController,
  start: (admitted: (boundTransport?: boolean) => void) => Promise<T>,
  budget?: { setupMs: number; transportMs: number; onDeadline?: () => void },
): Promise<T | undefined> {
  const { signal } = owner;
  if (signal.aborted) return;
  let timer: Clock | undefined;
  let dispatched = false;
  let finish!: (value: undefined) => void;
  const stopped = new Promise<undefined>(resolve => {
    finish = resolve;
  });
  const stop = () => finish(undefined);
  const expire = () => {
    owner.abort();
    budget?.onDeadline?.();
  };
  const admitted = (boundTransport = true) => {
    if (dispatched || signal.aborted) return;
    dispatched = true;
    clearTimeout(timer);
    if (budget && boundTransport)
      timer = setTimeout(expire, budget.transportMs);
  };
  signal.addEventListener('abort', stop, { once: true });
  if (budget) timer = setTimeout(expire, budget.setupMs);
  try {
    return await Promise.race([start(admitted), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/** External chart transports get a bounded setup and one transport tail. */
export const externalHealthMetricReadBudget = {
  setupMs: 15_000,
  transportMs: 35_000,
};
