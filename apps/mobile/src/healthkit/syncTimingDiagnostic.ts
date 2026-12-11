import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

/** Durations and counts only: no health values, sample identifiers or clock times. */
export type HealthSyncTiming =
  | {
      readonly kind: 'feature';
      readonly feature: HealthKitAutoSyncFeature;
      readonly durationMs: number;
      readonly pageReads: number;
      /** Native bridge calls as awaited in JS; includes native subqueries and bridge transport. */
      readonly sourceWaitMs?: number;
      /** Page persistence, including writer queue and transaction time; excludes read-only checkpoints. */
      readonly storageCommitMs?: number;
    }
  | {
      /** How long a request that joined an in-flight run waited for it to settle. */
      readonly kind: 'joinedWait';
      readonly waitMs: number;
    };

let listener: ((timing: HealthSyncTiming) => void) | undefined;

/** A diagnostics owner (test fixture or developer probe) installs one listener. */
export function observeHealthSyncTiming(
  next: (timing: HealthSyncTiming) => void,
): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = undefined;
  };
}

export type MeasureHealthSyncOperation = <T>(
  operation: () => Promise<T>,
) => Promise<T>;

/** A per-feature accumulator; resolving, rejecting and synchronous throws all count. */
export function beginHealthSyncPhaseTiming() {
  if (!listener) return undefined;
  const observer = listener;
  const featureStarted = performance.now();
  let sourceWaitMs = 0;
  let storageCommitMs = 0;
  const measure =
    (save: (ms: number) => void): MeasureHealthSyncOperation =>
    async operation => {
      const started = performance.now();
      try {
        return await operation();
      } finally {
        save(performance.now() - started);
      }
    };
  return {
    query: measure(ms => (sourceWaitMs += ms)),
    persist: measure(ms => (storageCommitMs += ms)),
    snapshot: () =>
      listener === observer
        ? {
            durationMs: performance.now() - featureStarted,
            sourceWaitMs,
            storageCommitMs,
          }
        : undefined,
  };
}

/** Leave the original call path untouched unless a diagnostic observer is installed. */
export function measureHealthSyncOperation<T>(
  measure: MeasureHealthSyncOperation | undefined,
  operation: () => Promise<T>,
) {
  return measure ? measure(operation) : operation();
}

/** Diagnostics must never change the outcome of HealthKit or storage work. */
export function reportHealthSyncTiming(timing: HealthSyncTiming) {
  const sanitized: HealthSyncTiming =
    timing.kind === 'feature'
      ? {
          kind: 'feature',
          feature: timing.feature,
          durationMs: Math.max(0, Math.round(timing.durationMs)),
          pageReads: timing.pageReads,
          ...(timing.sourceWaitMs === undefined
            ? {}
            : { sourceWaitMs: Math.max(0, Math.round(timing.sourceWaitMs)) }),
          ...(timing.storageCommitMs === undefined
            ? {}
            : {
                storageCommitMs: Math.max(
                  0,
                  Math.round(timing.storageCommitMs),
                ),
              }),
        }
      : { kind: 'joinedWait', waitMs: Math.max(0, Math.round(timing.waitMs)) };
  try {
    listener?.(sanitized);
  } catch {
    // An observer cannot change a real operation's result.
  }
}
