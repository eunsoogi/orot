import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { notifyExplicitHealthDataRefresh } from './explicitHealthDataRefresh';
import { notifyWorkoutObservationSelectionCommitted } from './foregroundWorkoutObservation';
import type { HealthKitAutoSyncResult } from './autoSync';
import { runPreviouslyRequestedHealthKit } from './autoSync';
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

let settingsSync:
  | { run: Promise<SettingsHealthSyncResult>; authorization: Promise<void> }
  | undefined;

/** Only the unified explicit Sync uses the established permission flow. Read the
 * current durable preferences again, since a delayed action may not own an old copy. */
export function requestAndSyncLocalHealthKit({
  canStart,
  canContinue = canStart,
  onAuthorizationSettled,
}: SettingsHealthSyncRequest): Promise<SettingsHealthSyncResult> {
  if (settingsSync) {
    settingsSync.authorization.then(onAuthorizationSettled);
    return settingsSync.run;
  }
  let settle!: () => void;
  const authorization = new Promise<void>(resolve => {
    settle = resolve;
  });
  authorization.then(onAuthorizationSettled);
  const run = (async (): Promise<SettingsHealthSyncResult> => {
    try {
      const [
        { healthKit },
        { openLocalStorage, isCurrentLocalRecordRepository },
      ] = await Promise.all([import('.'), import('../storage/secureDatabase')]);
      const repository = await openLocalStorage();
      const selected = await loadHealthKitAutoSyncSelection(repository);
      const result = await requestAndRefreshHealthKitAutoSync(selected, {
        repository,
        healthKit,
        now: () => new Date().toISOString(),
        mayRequestAuthorization: () =>
          canStart() && isCurrentLocalRecordRepository(repository),
        mayRefreshAfterAuthorization: async () =>
          (await canContinue()) && isCurrentLocalRecordRepository(repository),
        onAuthorizationSettled: settle,
        onAuthorizationCompleted: notifyWorkoutObservationSelectionCommitted,
      });
      if (result.status !== 'skipped') notifyExplicitHealthDataRefresh();
      return result.status === 'selection_save_failed'
        ? { status: 'retryable', attemptedFeatures: [] }
        : result;
    } catch {
      return { status: 'retryable', attemptedFeatures: [] };
    } finally {
      settle();
    }
  })();
  settingsSync = { run, authorization };
  const clear = () => {
    if (settingsSync?.run === run) settingsSync = undefined;
  };
  run.then(clear, clear);
  return run;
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
    const [{ healthKit }, { openLocalStorage }] = await Promise.all([
      import('.'),
      import('../storage/secureDatabase'),
    ]);
    const repository = await openLocalStorage();
    return await configureHealthKitAutoSync(selected, {
      repository,
      healthKit,
      now: () => new Date().toISOString(),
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
    const [{ healthKit }, { openLocalStorage }] = await Promise.all([
      import('.'),
      import('../storage/secureDatabase'),
    ]);
    const repository = await openLocalStorage();
    const options = {
      repository,
      healthKit,
      now: () => new Date().toISOString(),
    };
    // Await inside the try so a rejected run still settles as retryable.
    return await runPreviouslyRequestedHealthKit(options, mode);
  } catch {
    return { status: 'retryable', attemptedFeatures: [] };
  }
}
