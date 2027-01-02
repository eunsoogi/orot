/** Tells every listener, without saying more. A listener that fails, such as one of a
 * screen that has gone away, never blocks the others or the change it is told about. */
export function createSignal() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // See above.
        }
      }
    },
  };
}
