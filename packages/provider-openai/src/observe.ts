/** Runs an optional observer. Its failure cannot fail the stream. */
export function observe(callback: () => void): void {
  try {
    callback();
  } catch {
    /* Ignored by design. */
  }
}
