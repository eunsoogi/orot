import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

export type HealthKitSyncFeatureState =
  'pending' | 'running' | 'complete' | 'retryable';

export interface HealthKitSyncFeatureProgress {
  readonly feature: HealthKitAutoSyncFeature;
  readonly state: HealthKitSyncFeatureState;
}

/** One shared HealthKit run as Settings and onboarding both see it. Carries
 * category names and states only, never health values or sample identifiers. */
export interface HealthKitSyncProgress {
  /** `preparing`: a run is active but this request's categories have not been
   * listed yet, e.g. it joined behind an earlier automatic pass. */
  readonly phase: 'idle' | 'preparing' | 'running';
  readonly features: readonly HealthKitSyncFeatureProgress[];
  /** Categories that finished successfully ("nothing new" included). */
  readonly succeededCount: number;
  readonly failedCount: number;
}

/** The one bound both Settings and onboarding wait before saying the sync
 * continues in the background. The run itself is never cancelled. */
export const HEALTHKIT_SYNC_SCREEN_WAIT_MS = 30_000;

export type HealthKitSyncProgressEvent =
  | { readonly type: 'runStarted' }
  /** A joined request needs another pass after the current one. */
  | { readonly type: 'followUpQueued' }
  | {
      /** `followUp` passes keep earlier categories' settled states. */
      readonly type: 'passStarted';
      readonly features: readonly HealthKitAutoSyncFeature[];
      readonly followUp: boolean;
    }
  | {
      readonly type: 'featureStarted';
      readonly feature: HealthKitAutoSyncFeature;
    }
  | {
      readonly type: 'featureSettled';
      readonly feature: HealthKitAutoSyncFeature;
      readonly outcome: 'complete' | 'retryable';
    }
  | {
      readonly type: 'runSettled';
      readonly status: 'skipped' | 'complete' | 'retryable';
    };

export type HealthKitSyncProgressListener = (
  progress: HealthKitSyncProgress,
  event: HealthKitSyncProgressEvent,
) => void;

const idle: HealthKitSyncProgress = {
  phase: 'idle',
  features: [],
  succeededCount: 0,
  failedCount: 0,
};
let current = idle;
const listeners = new Set<HealthKitSyncProgressListener>();

/** The latest snapshot, so a screen that joins a run late still sees it. */
export function getHealthKitSyncProgress(): HealthKitSyncProgress {
  return current;
}

/** Subscribes to every later event; read `getHealthKitSyncProgress` for the state so far. */
export function subscribeHealthKitSyncProgress(
  listener: HealthKitSyncProgressListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called by the shared HealthKit runner only. Listeners cannot change its outcome. */
export function publishHealthKitSyncProgress(
  event: HealthKitSyncProgressEvent,
) {
  current = reduce(current, event);
  for (const listener of [...listeners]) {
    try {
      listener(current, event);
    } catch {
      // A closed screen's observer must not interrupt the sync it watches.
    }
  }
}

function reduce(
  progress: HealthKitSyncProgress,
  event: HealthKitSyncProgressEvent,
): HealthKitSyncProgress {
  switch (event.type) {
    case 'runStarted':
      return withFeatures('preparing', []);
    case 'followUpQueued':
      return withFeatures('preparing', progress.features);
    case 'passStarted': {
      const kept = event.followUp
        ? progress.features.filter(
            item => !event.features.includes(item.feature),
          )
        : [];
      return withFeatures('running', [
        ...kept,
        ...event.features.map(feature => ({
          feature,
          state: 'pending' as const,
        })),
      ]);
    }
    case 'featureStarted':
      return withState(progress, event.feature, 'running');
    case 'featureSettled':
      return withState(progress, event.feature, event.outcome);
    case 'runSettled':
      return withFeatures('idle', progress.features);
  }
}

function withState(
  progress: HealthKitSyncProgress,
  feature: HealthKitAutoSyncFeature,
  state: HealthKitSyncFeatureState,
): HealthKitSyncProgress {
  const listed = progress.features.some(item => item.feature === feature);
  const features = listed
    ? progress.features.map(item =>
        item.feature === feature ? { feature, state } : item,
      )
    : [...progress.features, { feature, state }];
  return withFeatures(progress.phase, features);
}

function withFeatures(
  phase: HealthKitSyncProgress['phase'],
  features: readonly HealthKitSyncFeatureProgress[],
): HealthKitSyncProgress {
  const count = (state: HealthKitSyncFeatureState) =>
    features.filter(item => item.state === state).length;
  return {
    phase,
    features,
    succeededCount: count('complete'),
    failedCount: count('retryable'),
  };
}
