import { registerPublishedDailyMemorySnapshot } from './publishedDailyMemorySnapshot';
import { installSavedMemoryShareRevision } from './savedMemoryShareRevision';
import {
  IOS_LIBRARY_PATH,
  open,
  openAppCanonicalDatabase,
  type DB,
} from '@op-engineering/op-sqlite';
import {
  type DatabaseFileState,
  type RecordRepository,
  ExistingDatabaseFileMissingError,
  initializeOpenedEncryptedStorage,
  openEncryptedStorage,
  PartialDatabaseFileSetError,
} from '@orot/storage';
import { fillSecureRandomBytes, keyStore } from './canonicalDatabaseKeys';
import { publishedRetentionAdmission } from './publishedRetentionAdmission';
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
  // Bound to the native protection number of this opening. Leaving or locking
  // the app spends it for good, so after publication it proves only that the
  // app was never left.
  const current = () => pending.isCurrent();
  let published = false;
  const publishedCurrent = () => published && repositoryCurrent();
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
        publishedCurrent,
        committedCookie,
      }),
    publishedRetentionAdmission(publishedCurrent),
  );
  try {
    // Only the private primary has a chance to publish this witness. An
    // unsupported TEMP schema must not take down reading or deletion.
    if (current())
      await database
        .transaction(installSavedMemoryShareRevision)
        .catch(() => undefined);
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

/** The generic keyed path installs tracking before returning its final protected
 * repository. Only adoption of that exact wrapper permits draining. */
export async function openGenericCanonicalRepository(input: {
  name: string;
  state: DatabaseFileState;
  observeUpgrade: (running: boolean) => void;
  enter: (step: StorageOpenStep) => void;
  captureRetirement: (retire: () => Promise<void>) => void;
  captureDatabase: (owner: DB) => void;
  isDatabaseCurrent: (owner: DB) => boolean;
  isRepositoryAdopted: (owner: DB, records: RecordRepository) => boolean;
  registerStop: (stop: () => void) => void;
}): Promise<RecordRepository> {
  let repositoryOwner: DB | undefined;
  input.enter('generic-key');
  const records = await openEncryptedStorage({
    name: input.name,
    keyStore,
    randomBytes: fillSecureRandomBytes,
    databaseFileState: () => Promise.resolve(input.state),
    observeUpgrade: input.observeUpgrade,
    openDatabase(name, encryptionKey, allowCreate = true) {
      input.enter('migration');
      repositoryOwner = guardCanonicalConnection(
        open({
          name,
          location: IOS_LIBRARY_PATH,
          encryptionKey,
          failOnCreate: !allowCreate,
        }),
        input.captureRetirement,
      );
      input.captureDatabase(repositoryOwner);
      return repositoryOwner;
    },
  });
  if (!repositoryOwner) throw new Error('The encrypted database is not open.');
  const owner = repositoryOwner;
  input.enter('local-setup');
  let preparedRecords: RecordRepository | undefined;
  const current = () => input.isDatabaseCurrent(owner);
  const adopted = () =>
    preparedRecords !== undefined &&
    input.isRepositoryAdopted(owner, preparedRecords);
  preparedRecords = await completeCanonicalLocalStorageSetup(
    owner,
    records,
    current,
    current,
    { canDrain: adopted, registerStop: input.registerStop },
  );
  return preparedRecords;
}
