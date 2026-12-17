type Clock = ReturnType<typeof setTimeout>;

// Bound setup independently; once admitted, let the native 15-second
// deadline settle before treating the transport as lost. The tail also
// covers the existing single owner reacquisition, without extending itself.
export async function boundedOverviewWorkout<T>(
  owner: AbortController,
  start: (admitted: () => void) => Promise<T>,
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
  const expire = () => owner.abort();
  const admitted = () => {
    if (dispatched || signal.aborted) return;
    dispatched = true;
    clearTimeout(timer);
    timer = setTimeout(expire, 35_000);
  };
  signal.addEventListener('abort', stop, { once: true });
  timer = setTimeout(expire, 15_000);
  try {
    return await Promise.race([start(admitted), stopped]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
