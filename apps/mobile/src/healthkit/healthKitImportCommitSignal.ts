/** A committed import delivers no record contents; a subscriber failure
 * cannot turn a durable import into a reported rollback. */
export function createHealthKitImportCommitSignal<
  Args extends unknown[] = [],
>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    subscribe(listener: (...args: Args) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify(...args: Args) {
      for (const listener of listeners) {
        try {
          listener(...args);
        } catch {
          // Other observers can still see the committed import.
        }
      }
    },
  };
}
