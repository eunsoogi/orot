/** A credential write invalidates live requests before its first asynchronous step.
 * Failed writes may leave the previous credential usable for a new explicit lookup,
 * but must never resurrect an already-issued transmission witness. No secret is held. */
export function createCredentialMutationOwner() {
  let revision = 0;
  let pending = 0;
  const listeners = new Set<() => void>();
  const settledListeners = new Set<() => void>();
  const notify = (observers: Set<() => void>) => {
    for (const listener of observers) {
      try {
        listener();
      } catch {
        /* Observer failure cannot prevent credential mutation. */
      }
    }
  };
  return {
    capture(): (() => boolean) | null {
      if (pending) return null;
      const captured = revision;
      return () => pending === 0 && revision === captured;
    },
    begin() {
      revision += 1;
      pending += 1;
      notify(listeners);
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        pending -= 1;
        if (pending === 0) notify(settledListeners);
      };
    },
    subscribe(listener: () => void, settled?: () => void) {
      listeners.add(listener);
      if (settled) settledListeners.add(settled);
      return () => {
        listeners.delete(listener);
        if (settled) settledListeners.delete(settled);
      };
    },
  };
}
