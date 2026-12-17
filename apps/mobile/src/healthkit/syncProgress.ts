import { reduceHealthKitSyncProgress } from './syncProgressState';
import {
  bindHealthKitSyncLocalResult,
  ownedHealthKitLocalResult,
} from './settingsHealthAuthorizationOwner';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

export type HealthKitSyncFeatureState =
  | 'pending'
  | 'running'
  | 'complete'
  | 'retryable'
  | 'noChange'
  | 'indeterminate';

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
  /** Latest finished shared run, distinct from its durable checkpoint. */
  readonly settledStatus?: 'skipped' | 'complete' | 'retryable';
  /** A real shared runner did finish; authorization-only results cannot issue this. */
  readonly runSettlement?: Readonly<{
    status: 'skipped' | 'complete' | 'retryable';
  }>;
  /** Categories that finished successfully ("nothing new" included). */
  readonly succeededCount: number;
  readonly failedCount: number;
}

/** The one bound both Settings and onboarding wait before saying the sync
 * continues in the background. The run itself is never cancelled. */
export const HEALTHKIT_SYNC_SCREEN_WAIT_MS = 30_000;

export type HealthKitSyncProgressEvent =
  | { readonly type: 'runStarted' }
  | { readonly type: 'runRetired' }
  | { readonly type: 'authorizationFailed' }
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
      readonly type: 'featureExcluded';
      readonly feature: HealthKitAutoSyncFeature;
    }
  | {
      readonly type: 'featureSettled';
      readonly feature: HealthKitAutoSyncFeature;
      readonly outcome: 'complete' | 'retryable' | 'noChange' | 'indeterminate';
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
  const run = latestOwnerCurrent?.() === false ? idle : current;
  const failure = explicitFailure;
  if (!failure || failure.order <= runOrder || !failure.current()) return run;
  let snapshot = failure.snapshots.get(run);
  if (!snapshot) {
    snapshot = { ...run, settledStatus: 'retryable' };
    failure.snapshots.set(run, snapshot);
  }
  return snapshot;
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
  if (event.type === 'runStarted') runOrder = ++attemptOrder;
  current = reduceHealthKitSyncProgress(current, event);
  for (const listener of [...listeners]) {
    try {
      listener(getHealthKitSyncProgress(), event);
    } catch {
      // A closed screen's observer must not interrupt the sync it watches.
    }
  }
}

export type HealthKitSyncProgressPublisher = (
  event: HealthKitSyncProgressEvent,
) => void;
let latestPublisher: HealthKitSyncProgressPublisher | undefined;
let latestOwnerCurrent: (() => boolean) | undefined;
let attemptOrder = 0;
let runOrder = 0;
let explicitFailure:
  | {
      order: number;
      current: () => boolean;
      snapshots: WeakMap<HealthKitSyncProgress, HealthKitSyncProgress>;
    }
  | undefined;

/** A pre-query authorization failure is an attempt, not a HealthKit run. */
export function beginHealthKitAuthorizationProgress(
  ownerCurrent?: () => boolean,
) {
  const order = ++attemptOrder;
  const owner = () => ownerCurrent?.() !== false;
  const attemptCurrent = () =>
    owner() && explicitFailure?.order === order && order > runOrder;
  return <Result extends object>(result: Result, eligible: boolean): Result => {
    bindHealthKitSyncLocalResult(result, () => eligible && attemptCurrent());
    if (
      eligible &&
      owner() &&
      order > runOrder &&
      (!explicitFailure || order > explicitFailure.order)
    ) {
      explicitFailure = {
        order,
        current: attemptCurrent,
        snapshots: new WeakMap(),
      };
      publishHealthKitSyncProgress({ type: 'authorizationFailed' });
    }
    return result;
  };
}
const completedPublishers = new WeakMap<
  object,
  HealthKitSyncProgressPublisher | null
>();

export function bindHealthKitSyncResultProgress(
  result: object,
  owner: HealthKitSyncProgressPublisher,
  visible = true,
) {
  completedPublishers.set(result, visible ? owner : null);
}

/** Explicit pre-run authorization outcomes have no shared publisher. */
export function currentHealthKitSyncResultProgress(result: object): boolean {
  if (!ownedHealthKitLocalResult(result)) return false;
  const owner = completedPublishers.get(result);
  if (owner === null) return false;
  return (
    !owner ||
    (owner === latestPublisher &&
      latestOwnerCurrent?.() !== false &&
      !(
        explicitFailure &&
        explicitFailure.order > runOrder &&
        explicitFailure.current()
      ))
  );
}

/** A superseded writer can finish its own request, but not repaint another run. */
export function isHealthKitSyncProgressPublisherCurrent(
  publisher: HealthKitSyncProgressPublisher,
): boolean {
  return latestPublisher === publisher && latestOwnerCurrent?.() !== false;
}

export function createHealthKitSyncProgressPublisher(
  ownerCurrent?: () => boolean,
): HealthKitSyncProgressPublisher {
  let started = false;
  let finished = false;
  const publish: HealthKitSyncProgressPublisher = event => {
    if (ownerCurrent?.() === false) return;
    if (event.type === 'runStarted') {
      if (started) return;
      started = true;
      latestPublisher = publish;

      latestOwnerCurrent = ownerCurrent;
    }
    if (finished || latestPublisher !== publish) return;
    if (event.type === 'runSettled' || event.type === 'runRetired')
      finished = true;
    publishHealthKitSyncProgress(event);
  };
  return publish;
}
