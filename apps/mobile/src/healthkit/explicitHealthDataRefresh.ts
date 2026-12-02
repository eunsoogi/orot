const listeners = new Set<() => void>();

/** A completed explicit Settings operation can invalidate a retained library;
 * simply opening or closing that route is not a data-change event. */
export function notifyExplicitHealthDataRefresh() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A retired view cannot affect the completed Settings operation.
    }
  }
}

export function subscribeExplicitHealthDataRefresh(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
