/** The optional opening journal must commit before display, but it cannot
 * indefinitely delay the grounded answer. Expiry retires only this preview. */
export async function deliverReviewedOpening(
  controller: AbortController,
  remainingMs: number,
  deliver: () => Promise<boolean>,
) {
  const { signal } = controller;
  if (signal.aborted) return 'cancelled';
  if (remainingMs <= 0) {
    controller.abort();
    return 'timeout';
  }
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, remainingMs);
  let stop = () => {};
  const cancelled = new Promise<false>(resolve => {
    stop = () => resolve(false);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    const published = await Promise.race([deliver(), cancelled]);
    return signal.aborted
      ? timedOut
        ? 'timeout'
        : 'cancelled'
      : published
        ? 'completed'
        : 'unavailable';
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', stop);
  }
}
