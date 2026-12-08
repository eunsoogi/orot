import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

/** Durations and counts only: no health values, sample identifiers or clock times. */
export type HealthSyncTiming =
  | {
      readonly kind: 'feature';
      readonly feature: HealthKitAutoSyncFeature;
      readonly durationMs: number;
      readonly pageReads: number;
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

/** Diagnostics must never change the outcome of HealthKit or storage work. */
export function reportHealthSyncTiming(timing: HealthSyncTiming) {
  const sanitized: HealthSyncTiming =
    timing.kind === 'feature'
      ? {
          kind: 'feature',
          feature: timing.feature,
          durationMs: Math.max(0, Math.round(timing.durationMs)),
          pageReads: timing.pageReads,
        }
      : { kind: 'joinedWait', waitMs: Math.max(0, Math.round(timing.waitMs)) };
  try {
    listener?.(sanitized);
  } catch {
    // An observer cannot change a real operation's result.
  }
}
