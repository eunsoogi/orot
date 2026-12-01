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

export interface PendingCanonicalLocalStartup {
  readonly connection: DB;
  isCurrent(): boolean;
  publish(): boolean;
  releaseAfterClose(): boolean;
}

/** The absent/partial-file path retains the ordinary Backup error model.
 * Once native open is attempted, a failed handle cannot fall back to open(). */
export async function readCanonicalStartupPath(
  fileState: () => Promise<DatabaseFileState>,
) {
  const state = await fileState();
  if (state !== 'present') return { state, pending: undefined };
  try {
    return { state, pending: await openAppCanonicalDatabase?.() };
  } catch (error) {
    const current = await fileState();
    if (current === 'partial') throw new PartialDatabaseFileSetError();
    if (current === 'missing') throw new ExistingDatabaseFileMissingError();
    throw error;
  }
}

/** Migrate and initialize the exact ordinary facade that the native factory
 * produced. The native publication performs its own committed readback. */
export async function finishCanonicalLocalStartup(
  pending: PendingCanonicalLocalStartup,
  database: DB,
  repositoryCurrent: () => boolean,
) {
  const current = () => pending.isCurrent();
  // This existing-file factory only admits a natively verified ready key.
  const records = await initializeOpenedEncryptedStorage(
    database,
    async () => {},
    current,
  );
  const repository = await completeCanonicalLocalStorageSetup(
    database,
    records,
    current,
    repositoryCurrent,
  );
  if (!current() || pending.publish() !== true) {
    throw new Error('The native canonical database was not published.');
  }
  return repository;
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
