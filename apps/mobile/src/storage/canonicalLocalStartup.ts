import { openAppCanonicalDatabase, type DB } from '@op-engineering/op-sqlite';
import { initializeOpenedEncryptedStorage } from '@orot/storage';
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
}

/** A missing offer means the native factory did not open anything. Once it
 * returns an offer, any setup or publication failure belongs to that handle. */
export async function takeCanonicalLocalStartup() {
  return openAppCanonicalDatabase?.();
}

/** Migrate and initialize the exact ordinary facade that the native factory
 * produced. The native publication performs its own committed readback. */
export async function finishCanonicalLocalStartup(
  pending: PendingCanonicalLocalStartup,
  database: DB,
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
