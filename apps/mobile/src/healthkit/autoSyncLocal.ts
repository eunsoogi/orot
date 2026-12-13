import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { notifyExplicitHealthDataRefresh } from './explicitHealthDataRefresh';
import { notifyWorkoutObservationSelectionCommitted } from './foregroundWorkoutObservation';
import type { HealthKitAutoSyncResult } from './autoSync';
import { runPreviouslyRequestedHealthKit } from './autoSync';
import { getHealthKitSyncProgress } from './syncProgress';
import {
  bindHealthKitSyncLocalResult,
  joinSettingsHealthAuthorization,
} from './settingsHealthAuthorizationOwner';
import {
  configureHealthKitAutoSync,
  requestAndRefreshHealthKitAutoSync,
} from './autoSyncSettings';
import type {
  HealthKitAutoSyncConfigurationResult,
  HealthKitAuthorizationFailure,
} from './autoSyncSettings';
import {
  loadHealthKitAutoSyncSelection,
  loadHealthKitAutoSyncStatus,
  saveHealthKitAutoSyncSelection,
} from './autoSyncCheckpoint';
import type { HealthKitAutoSyncFeature } from './autoSyncCheckpoint';

const pendingLocalRuns = new Map<
  'automatic' | 'manual',
  Promise<HealthKitAutoSyncResult>
>();

/** An explicit sync can replay already-requested visible workouts, but never
 * request HealthKit authorization. Launch/foreground stays incremental. */
export function syncLocalPreviouslyRequestedHealthKit(
  mode: 'automatic' | 'manual' = 'automatic',
): Promise<HealthKitAutoSyncResult> {
  const pending = pendingLocalRuns.get(mode);
  if (pending) return pending;

  const run = syncLocalHealthKit(mode);
  pendingLocalRuns.set(mode, run);
  const clear = () => {
    if (pendingLocalRuns.get(mode) === run) pendingLocalRuns.delete(mode);
  };
  run.then(clear, clear);
  return run;
}

/** Loads saved opt-ins without exposing HealthKit's unobservable read grants. */
export async function loadLocalHealthKitAutoSyncSelection(): Promise<
  HealthKitAutoSyncFeature[]
> {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  const repository = await openLocalStorage();
  return loadHealthKitAutoSyncSelection(repository);
}

/** Reads only the last aggregate status and time for the Settings recovery view. */
export async function loadLocalHealthKitAutoSyncStatus() {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  const repository = await openLocalStorage();
  return loadHealthKitAutoSyncStatus(repository);
}

export interface SettingsHealthSyncRequest {
  readonly canStart: () => boolean;
  readonly canContinue?: () => boolean | Promise<boolean>;
  readonly onAuthorizationSettled: () => void;
}

/** Selection is only preference data. A checkbox never requests, reads, or
 * broadcasts an explicit health refresh; the durable receipt controls its check. */
export async function saveLocalHealthKitAutoSyncSelection(
  selected: readonly HealthKitAutoSyncFeature[],
  onSelectionCommitted: () => void,
  canStart: () => boolean,
): Promise<HealthKitAutoSyncConfigurationResult> {
  try {
    const { openLocalStorage, isCurrentLocalRecordRepository } =
      await import('../storage/secureDatabase');
    const repository = await openLocalStorage();
    if (!canStart() || !isCurrentLocalRecordRepository(repository))
      return { status: 'selection_save_failed', attemptedFeatures: [] };
    await saveHealthKitAutoSyncSelection(repository, selected, () =>
      new Date().toISOString(),
    );
    if (!isCurrentLocalRecordRepository(repository))
      return { status: 'selection_save_failed', attemptedFeatures: [] };
  } catch {
    return { status: 'selection_save_failed', attemptedFeatures: [] };
  }
  if (!selected.includes('workouts'))
    notifyWorkoutObservationSelectionCommitted();
  onSelectionCommitted();
  return { status: 'skipped', attemptedFeatures: [] };
}

export type SettingsHealthSyncResult = HealthKitAutoSyncResult & {
  readonly authorizationFailure?: HealthKitAuthorizationFailure;
};

/** Only the unified explicit Sync uses the established permission flow. */
export async function requestAndSyncLocalHealthKit({
  canStart,
  canContinue = canStart,
  onAuthorizationSettled,
}: SettingsHealthSyncRequest): Promise<SettingsHealthSyncResult> {
  const initialProgress = getHealthKitSyncProgress();
  let notified = false;
  const notify = () => {
    if (notified) return;
    notified = true;
    onAuthorizationSettled();
  };
  let owns: (() => boolean) | undefined;
  try {
    const [
      { healthKit },
      { openLocalStorage, isCurrentLocalRecordRepository },
    ] = await Promise.all([import('.'), import('../storage/secureDatabase')]);
    const repository = await openLocalStorage();
    const repositoryCurrent = () => isCurrentLocalRecordRepository(repository);
    owns = repositoryCurrent;
    const result = await joinSettingsHealthAuthorization({
      repository,
      owner: canStart,
      current: () => repositoryCurrent() && canStart(),
      notify,
      async start(settle) {
        try {
          const selected = await loadHealthKitAutoSyncSelection(repository);
          const refreshed = await requestAndRefreshHealthKitAutoSync(selected, {
            repository,
            healthKit,
            now: () => new Date().toISOString(),
            progressOwnerCurrent: repositoryCurrent,
            mayRequestAuthorization: () => canStart() && repositoryCurrent(),
            mayRefreshAfterAuthorization: async () =>
              (await canContinue()) && repositoryCurrent(),
            onAuthorizationSettled: settle,
            onAuthorizationCompleted:
              notifyWorkoutObservationSelectionCommitted,
          });
          if (refreshed.status !== 'skipped' && repositoryCurrent())
            notifyExplicitHealthDataRefresh();
          return bindHealthKitSyncLocalResult(
            refreshed.status === 'selection_save_failed'
              ? { status: 'retryable', attemptedFeatures: [] }
              : refreshed,
            repositoryCurrent,
          );
        } catch {
          return bindHealthKitSyncLocalResult(
            { status: 'retryable', attemptedFeatures: [] },
            repositoryCurrent,
          );
        }
      },
    });
    return (
      result ??
      bindHealthKitSyncLocalResult(
        { status: 'skipped', attemptedFeatures: [] },
        repositoryCurrent,
      )
    );
  } catch {
    return bindHealthKitSyncLocalResult(
      { status: 'retryable', attemptedFeatures: [] },
      owns ??
        (() => canStart() && getHealthKitSyncProgress() === initialProgress),
    );
  } finally {
    notify();
  }
}

/** Saves the user's category choices, requests access once, and runs the first refresh.
 * `onAuthorizationCompleted` lets a caller continue as soon as the iOS access
 * request returns, while the first refresh keeps running in this promise. */
export async function configureLocalHealthKitAutoSync(
  selected: readonly HealthKitAutoSyncFeature[],
  onSelectionCommitted?: () => void,
  onAuthorizationCompleted?: () => void,
): Promise<HealthKitAutoSyncConfigurationResult> {
  let committed = false;
  try {
    const [
      { healthKit },
      { openLocalStorage, isCurrentLocalRecordRepository },
    ] = await Promise.all([import('.'), import('../storage/secureDatabase')]);
    const repository = await openLocalStorage();
    return await configureHealthKitAutoSync(selected, {
      repository,
      healthKit,
      now: () => new Date().toISOString(),
      progressOwnerCurrent: () => isCurrentLocalRecordRepository(repository),
      onSelectionCommitted() {
        committed = true;
        notifyWorkoutObservationSelectionCommitted();
        onSelectionCommitted?.();
      },
      onAuthorizationCompleted,
    });
  } catch {
    if (committed) reportHealthImportDiagnostic('sync_failed_after_selection');
    // A failure after the durable write belongs to refresh, not preference save.
    return committed
      ? { status: 'retryable', attemptedFeatures: [] }
      : { status: 'selection_save_failed', attemptedFeatures: [] };
  } finally {
    // The Settings view may close before authorization or importing settles.
    // The persisted operation, not its screen, owns the refresh notice.
    if (committed) notifyExplicitHealthDataRefresh();
  }
}

async function syncLocalHealthKit(
  mode: 'automatic' | 'manual',
): Promise<HealthKitAutoSyncResult> {
  try {
    const [
      { healthKit },
      { openLocalStorage, isCurrentLocalRecordRepository },
    ] = await Promise.all([import('.'), import('../storage/secureDatabase')]);
    const repository = await openLocalStorage();
    const options = {
      repository,
      healthKit,
      now: () => new Date().toISOString(),
      progressOwnerCurrent: () => isCurrentLocalRecordRepository(repository),
    };
    const owner =
      mode === 'automatic' ? currentCanonicalEvidenceOwner() : undefined;
    // Await inside the try so a rejected run still settles as retryable.
    return await runPreviouslyRequestedHealthKit(
      {
        ...options,
        ...(owner
          ? {
              medicationImportOwner: () =>
                isCurrentLocalRecordRepository(repository) &&
                currentCanonicalEvidenceOwner() === owner
                  ? owner
                  : undefined,
            }
          : {}),
      },
      mode,
    );
  } catch {
    return { status: 'retryable', attemptedFeatures: [] };
  }
}
