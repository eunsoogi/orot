import { readProviderDiagnosticsBridge } from '../providers/diagnostics';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';
import { commonObservationFeatures } from './commonObservations/types';

/** Durations and counts only: no health values, sample identifiers or clock times. */
export type HealthSyncTiming =
  | {
      readonly kind: 'feature';
      readonly feature: HealthKitAutoSyncFeature;
      readonly durationMs: number;
      /** Attempted anchored source page calls, including rejected awaits. */
      readonly pageReads: number;
      /** Native bridge calls as awaited in JS; includes native subqueries and bridge transport. */
      readonly sourceWaitMs?: number;
      /** Awaited page persistence (including queue time and failures), not SQL CPU time. */
      readonly storageCommitMs?: number;
    }
  | {
      /** How long a request that joined an in-flight run waited for it to settle. */
      readonly kind: 'joinedWait';
      readonly waitMs: number;
    };

let listener: { notify: (timing: HealthSyncTiming) => void } | undefined;

/** A diagnostics owner (test fixture or developer probe) installs one listener. */
export function observeHealthSyncTiming(
  next: (timing: HealthSyncTiming) => void,
): () => void {
  const registration = { notify: next };
  listener = registration;
  return () => {
    if (listener === registration) listener = undefined;
  };
}

export type MeasureHealthSyncOperation = <T>(
  operation: () => Promise<T>,
) => Promise<T>;

/** A per-feature accumulator; resolving, rejecting and synchronous throws all count. */
export function beginHealthSyncPhaseTiming() {
  const native = nativeTimingSink();
  const observer = listener;
  if (!observer && !native) return undefined;
  let valid = true;
  let last = 0;
  const tick = () => {
    if (!valid) return undefined;
    try {
      const now = performance.now();
      if (Number.isFinite(now) && now >= last) {
        last = now;
        return now;
      }
    } catch {
      // Only the diagnostic has failed; do not change the real operation.
    }
    valid = false;
    return undefined;
  };
  const featureStarted = tick();
  if (featureStarted === undefined) return undefined;
  let sourceWaitMs = 0;
  let storageCommitMs = 0;
  const measure =
    (save: (ms: number) => void): MeasureHealthSyncOperation =>
    async operation => {
      const started = tick();
      try {
        return await operation();
      } finally {
        const ended = tick();
        if (started !== undefined && ended !== undefined) save(ended - started);
      }
    };
  const snapshot = () => {
    const ended = tick();
    return ended === undefined
      ? undefined
      : {
          durationMs: ended - featureStarted,
          sourceWaitMs,
          storageCommitMs,
        };
  };
  let finished = false;
  return {
    query: measure(ms => (sourceWaitMs += ms)),
    persist: measure(ms => (storageCommitMs += ms)),
    /** Existing synthetic observers can read their own in-flight counters. */
    snapshot: () =>
      observer && listener === observer ? snapshot() : undefined,
    finish(feature: HealthKitAutoSyncFeature, pageReads: number) {
      if (finished) return;
      finished = true;
      const value = snapshot();
      if (!value) return;
      const packet = {
        kind: 'feature' as const,
        feature,
        pageReads,
        durationMs: Math.round(value.durationMs),
        sourceWaitMs: Math.round(value.sourceWaitMs),
        storageCommitMs: Math.round(value.storageCommitMs),
      };
      // A viewer/fixture observer and native sink are independent captured
      // recipients. A newly installed recipient must never get an old run.
      if (observer && listener === observer) reportHealthSyncTiming(packet);
      const current = native && nativeTimingSink();
      if (
        native &&
        current?.owner === native.owner &&
        current.report === native.report
      )
        emitNativeTiming(native, packet);
    },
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
  if (!listener) return;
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
    listener?.notify(sanitized);
  } catch {
    // A fixture observer cannot change native timing or a real operation.
  }
}

type NativeTimingSink = NonNullable<
  ReturnType<typeof readProviderDiagnosticsBridge>
>;

type CapturedTimingSink = {
  owner: NativeTimingSink;
  report: NonNullable<NativeTimingSink['report']>;
};

function nativeTimingSink(): CapturedTimingSink | undefined {
  try {
    const sink = readProviderDiagnosticsBridge('healthSyncPhaseTimingEnabled');
    if (sink?.healthSyncPhaseTimingEnabled !== true) return;
    const report = sink.report;
    if (typeof report === 'function') return { owner: sink, report };
  } catch {
    return undefined;
  }
}

const timingFeatures = new Set<string>([
  ...commonObservationFeatures,
  'bloodPressure',
  'medications',
  'sleep',
]);

/** Native independently checks every field and both launch flags before logging. */
function emitNativeTiming(
  sink: CapturedTimingSink,
  timing: Extract<HealthSyncTiming, { kind: 'feature' }>,
) {
  const { durationMs, pageReads, sourceWaitMs, storageCommitMs } = timing;
  const clocks = [durationMs, sourceWaitMs, storageCommitMs];
  if (
    !timingFeatures.has(timing.feature) ||
    !clocks.every(
      ms =>
        ms !== undefined &&
        Number.isSafeInteger(ms) &&
        ms >= 0 &&
        ms <= 604_800_000,
    ) ||
    !Number.isSafeInteger(pageReads) ||
    pageReads < 0 ||
    pageReads > 1_000_000
  )
    return;
  try {
    sink.report.call(
      sink.owner,
      'health_sync_phase_timing',
      timing.feature,
      [durationMs, pageReads, sourceWaitMs, storageCommitMs].join(','),
    );
  } catch {
    // Optional native diagnostic work must not change sync outcome.
  }
}
