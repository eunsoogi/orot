import { captureOverviewSleepCommit } from '../routes/overview/overviewSleepCommits';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import type { HealthKitAutoSyncResult } from './autoSync';
import { runPreviouslyRequestedHealthKit } from './autoSync';

type SyncMode = 'automatic' | 'manual';
type LocalRuns = Map<SyncMode, Promise<HealthKitAutoSyncResult>>;
const pendingLocalRuns = new WeakMap<object, LocalRuns>();

/** An explicit sync can replay already-requested visible workouts, but never
 * request HealthKit authorization. Launch/foreground stays incremental. */
export function syncLocalPreviouslyRequestedHealthKit(
  mode: SyncMode = 'automatic',
): Promise<HealthKitAutoSyncResult> {
  return syncLocalHealthKit(mode);
}

async function syncLocalHealthKit(
  mode: SyncMode,
): Promise<HealthKitAutoSyncResult> {
  try {
    const [
      { healthKit },
      { openLocalStorage, isCurrentLocalRecordRepository },
    ] = await Promise.all([import('.'), import('../storage/secureDatabase')]);
    const repository = await openLocalStorage();
    const owns = () => isCurrentLocalRecordRepository(repository);
    if (!owns()) return { status: 'retryable', attemptedFeatures: [] };
    // An older database can still be draining its native query. It cannot
    // absorb an explicit or startup attempt for the newly adopted repository.
    const ownerRuns: LocalRuns = pendingLocalRuns.get(repository) ?? new Map();
    const pending = ownerRuns.get(mode);
    if (pending) return await pending;
    const owner =
      mode === 'automatic' ? currentCanonicalEvidenceOwner() : undefined;
    const run = runPreviouslyRequestedHealthKit(
      {
        repository,
        healthKit,
        now: () => new Date().toISOString(),
        progressOwnerCurrent: owns,
        sleepImportCommit: captureOverviewSleepCommit(() =>
          owns() ? currentCanonicalEvidenceOwner() : undefined,
        ),
        ...(owner
          ? {
              medicationImportOwner: () =>
                owns() && currentCanonicalEvidenceOwner() === owner
                  ? owner
                  : undefined,
            }
          : {}),
      },
      mode,
    );
    ownerRuns.set(mode, run);
    pendingLocalRuns.set(repository, ownerRuns);
    try {
      return await run;
    } finally {
      if (ownerRuns.get(mode) === run) ownerRuns.delete(mode);
      if (!ownerRuns.size) pendingLocalRuns.delete(repository);
    }
  } catch {
    return { status: 'retryable', attemptedFeatures: [] };
  }
}
