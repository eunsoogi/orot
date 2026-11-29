const listeners = new Set<() => void>();
const heartRateListeners = new Set<() => void>();

/** The raw heart-rate source may change native workout-associated values too. */
export function subscribeOverviewHeartRateImportCommitted(
  listener: () => void,
) {
  heartRateListeners.add(listener);
  return () => {
    heartRateListeners.delete(listener);
  };
}

/** Reports a committed raw Heart Rate input independently of local mirror row counts. */
export function notifyOverviewHeartRateImportCommitted() {
  notify(heartRateListeners);
}

/** A local signal only: no imported workout identity or contents leave storage. */
export function subscribeWorkoutImportCommitted(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyWorkoutImportCommitted() {
  notify(listeners);
}

function notify(subscribers: Set<() => void>) {
  for (const listener of subscribers) {
    try {
      listener();
    } catch {
      // An observer cannot roll back an already committed import.
    }
  }
}
