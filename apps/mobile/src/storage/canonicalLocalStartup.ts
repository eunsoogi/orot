import { registerPublishedDailyMemorySnapshot } from './publishedDailyMemorySnapshot';
import { openAppCanonicalDatabase, type DB } from '@op-engineering/op-sqlite';
import {
  type DatabaseFileState,
  ExistingDatabaseFileMissingError,
  initializeOpenedEncryptedStorage,
  PartialDatabaseFileSetError,
} from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from './canonicalLocalStorageSetup';
import { manualDeletionNativeDiagnostics } from './manualDeletionNativeDiagnostics';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from './protectedReadEpoch';
import { inspectSelectedDatabaseConnection } from './selectedDatabaseConnection';
import { observeSharedDatabase } from './sharedDatabaseDiagnostics';
import type { StorageOpenStep } from './storageOpenStep';

export interface PendingCanonicalLocalStartup {
  readonly connection: DB;
  isCurrent(): boolean;
  publish(): boolean;
  releaseAfterClose(): boolean;
}

/** Preserve Backup recovery before requesting first-run creation. The device
 * pending marker and key are independently verified by the native factory. */
export async function readCanonicalStartupPath(
  fileState: () => Promise<DatabaseFileState>,
  prepareFirstInstallKey: (state: DatabaseFileState) => Promise<unknown>,
) {
  const state = await fileState();
  if (state === 'partial') return { state, pending: undefined };
  if (state === 'missing') await prepareFirstInstallKey(state);
  try {
    const pending =
      state === 'missing'
        ? await openAppCanonicalDatabase?.('first-install')
        : await openAppCanonicalDatabase?.();
    return { state, pending };
  } catch (error) {
    const current = await fileState();
    if (current === 'partial') throw new PartialDatabaseFileSetError();
    if (state === 'present' && current === 'missing')
      throw new ExistingDatabaseFileMissingError();
    throw error;
  }
}

/** Migrate and initialize the exact ordinary facade that the native factory
 * produced. The native publication performs its own committed readback. */
export async function finishCanonicalLocalStartup(
  pending: PendingCanonicalLocalStartup,
  database: DB,
  repositoryCurrent: () => boolean,
  observeUpgrade?: (running: boolean) => void,
  // Observation only: names the phase for the startup failure diagnostics.
  enter: (step: StorageOpenStep) => void = () => {},
  removalPublication?: {
    isAdopted(): boolean;
    registerStop(stop: () => void): void;
  },
) {
  const current = () => pending.isCurrent();
  let published = false;
  let stopRemovalTracking: (() => void) | undefined;
  const removalOwner = {
    canDrain: () =>
      published && (removalPublication?.isAdopted() ?? repositoryCurrent()),
    registerStop: (stop: () => void) => {
      stopRemovalTracking = stop;
      removalPublication?.registerStop(stop);
    },
  };
  // The native owner commits the ready marker only after it verifies this schema and file set.
  enter('migration');
  const records = await initializeOpenedEncryptedStorage(
    database,
    async () => {},
    current,
    running => {
      if (!running || current()) observeUpgrade?.(running);
    },
  );
  enter('local-setup');
  const repository = await completeCanonicalLocalStorageSetup(
    database,
    records,
    current,
    repositoryCurrent,
    removalOwner,
    (facade, committedCookie) =>
      registerPublishedDailyMemorySnapshot(facade, {
        startupCurrent: current,
        publishedCurrent: () => published && repositoryCurrent(),
        committedCookie,
      }),
  );
  try {
    enter('publication');
    if (!current() || pending.publish() !== true) {
      throw new Error('The native canonical database was not published.');
    }
    published = true;
    return repository;
  } catch (error) {
    stopRemovalTracking?.();
    throw error;
  }
}

/** Both the native existing-file path and first-run use the same settlement
 * and read-epoch wrappers. Capture retirement before any native selection. */
export function guardCanonicalConnection(
  connection: DB,
  captureRetirement: (retire: () => Promise<void>) => void,
): DB {
  const selected = inspectSelectedDatabaseConnection(connection);
  captureRetirement(selected.retire);
  const guarded = guardedNativeDatabase(
    connection,
    manualDeletionNativeDiagnostics(),
    selected.select(),
  );
  const owner = observeSharedDatabase(guarded);
  aliasProtectedReadEpoch(guarded, owner);
  return owner;
}

/** Release a failed native startup only after its original handle confirms
 * physical closure. A stale offer cannot free a newer native reservation. */
export function guardPendingCanonicalStartup(
  pending: PendingCanonicalLocalStartup,
  captureRetirement: (retire: () => Promise<void>) => void,
) {
  return guardCanonicalConnection(pending.connection, retire => {
    captureRetirement(async () => {
      await retire();
      if (!pending.releaseAfterClose())
        throw new Error('Canonical database closure is unconfirmed.');
    });
  });
}
