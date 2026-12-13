import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import type { HealthKitAutoSyncResult } from './autoSync';
import { runPreviouslyRequestedHealthKit } from './autoSync';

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
