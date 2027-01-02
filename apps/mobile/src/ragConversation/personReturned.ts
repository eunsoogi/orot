/** Resolves in the unlocked app in front, or when `signal` ends the wait. */
export const personReturned = (
  app: { readonly whenActive: (run: () => void) => void },
  signal: AbortSignal,
) =>
  new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const done = () => {
      signal.removeEventListener('abort', done);
      resolve();
    };
    signal.addEventListener('abort', done, { once: true });
    app.whenActive(done);
  });
