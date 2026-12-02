import { createNativeProtectedDataWitness } from './nativeProtectedData';

export function createStartupMigrationProgress() {
  const listeners = new Set<() => void>();
  let owner: object | undefined;
  let running = false;
  const update = (next: boolean) => {
    if (next === running) return;
    running = next;
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // One presentation subscriber must not block canonical startup.
      }
    }
  };
  return {
    getSnapshot: () => running,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin() {
      const lease = {};
      owner = lease;
      update(false);
      return {
        report(next: boolean) {
          if (owner === lease) update(next);
        },
        retire() {
          if (owner !== lease) return;
          owner = undefined;
          update(false);
        },
      };
    },
  };
}

/** One truth-valued signal for the existing launch surface. It carries no
 * database access, retry authority, row data, or inferred percentage. */
export const startupMigrationProgress = createStartupMigrationProgress();

export function startStartupMigrationObservation() {
  const observer = startupMigrationProgress.begin();
  let unsubscribe: (() => void) | undefined;
  try {
    unsubscribe = createNativeProtectedDataWitness()?.subscribeToLoss(
      observer.retire,
      false,
    );
  } catch {
    // Unavailable reporting must not change the startup/recovery result.
    observer.retire();
  }
  return {
    report: observer.report,
    retire() {
      observer.retire();
      try {
        unsubscribe?.();
      } catch {
        // Cleanup is presentation-only and cannot mask the DB result.
      }
    },
  };
}
