/** Notify XCTest only after the synthetic read can receive the dismissal abort. */
export async function waitForSavedReportSourceRead(
  signal: AbortSignal,
  releaseAfterMs?: number,
  onArmed?: () => void,
): Promise<boolean> {
  if (signal.aborted) return false;
  await new Promise<void>(release => {
    const timer =
      releaseAfterMs === undefined
        ? undefined
        : setTimeout(finish, releaseAfterMs);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      release();
    }
    signal.addEventListener('abort', finish, { once: true });
    onArmed?.();
  });
  return !signal.aborted;
}
