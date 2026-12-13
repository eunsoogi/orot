import { attachReadableRecordList } from './readableRecordList';
import { beginColdOverviewSpan } from '../appEntry/coldOverviewTrace';
import { bindAppointmentRepositoryOwner } from './appointmentRepositoryOwner';
import { startStartupMigrationObservation } from './startupMigrationProgress';
import { createSecureOverviewReader } from './secureOverviewReader';
import { validOverviewDatabaseKey } from './overviewKeychainReadiness';
import { IOS_LIBRARY_PATH, isSQLCipher, open } from '@op-engineering/op-sqlite';
import {
  createAppointmentRepository,
  openEncryptedStorage,
  resolveDatabaseKey,
} from '@orot/storage';
import type {
  AppointmentRepository,
  RecordRepository,
  SqlDatabase,
} from '@orot/storage';
import type { DB } from '@op-engineering/op-sqlite';
import {
  getDatabaseFileState,
  isDatabaseKeyBackupEligible,
  migrateDatabaseKeyForBackup,
} from '../backup/nativeBackupMigration';
import { reportSecureDatabaseOpenFailure } from './secureDatabaseOpenDiagnostics';
import { withAppointmentChangeEvents } from '../appointments/appointmentChangeEvents';
import { bindCanonicalEvidenceOwner } from './canonicalEvidenceOwner';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from './canonicalLocalStorageSetup';
import {
  finishCanonicalLocalStartup,
  guardCanonicalConnection,
  guardPendingCanonicalStartup,
  readCanonicalStartupPath,
} from './canonicalLocalStartup';
import { keyStore, fillSecureRandomBytes } from './canonicalDatabaseKeys';
import { beginDatabaseTrace } from './databaseContentionTrace';
import { noteCanonicalRetirementUnconfirmed } from './canonicalRetirementState';
import {
  noteStorageOpenOutcome,
  type StorageOpenStep,
} from './storageOpenStep';
export const DATABASE_NAME = 'orot-secure.db';
let database: DB | null = null;
let opening: Promise<RecordRepository> | null = null;
let currentRepository: RecordRepository | null = null;
bindCanonicalEvidenceOwner(() =>
  database && currentRepository
    ? agentMemoryDatabaseFacade(database)
    : undefined,
);
export function openLocalStorage(): Promise<RecordRepository> {
  if (!isSQLCipher()) {
    return Promise.reject(
      new Error('The native SQLite build does not include SQLCipher.'),
    );
  }
  if (!opening) {
    const timing = beginColdOverviewSpan('database', 'owner');
    const openTrace = beginDatabaseTrace('open');
    openTrace?.('started');
    const migration = startStartupMigrationObservation();
    let retireOpenedDatabase: (() => Promise<void>) | undefined;
    let stopRemovalTracking: (() => void) | undefined;
    const retainRemovalCleanup = (stop: () => void) => {
      stopRemovalTracking = stop;
    };
    let step: StorageOpenStep = 'native-open';
    const enter = (next: StorageOpenStep) => {
      step = next;
    };
    opening = (async () => {
      // Retain the readable key path if its eligibility migration fails.
      try {
        await migrateDatabaseKeyForBackup();
      } catch {
        // The app runtime retries the migration on the next launch without rotating the SQLCipher key.
      }
      const { state, pending } = await readCanonicalStartupPath(
        () => getDatabaseFileState(DATABASE_NAME, IOS_LIBRARY_PATH),
        firstInstallState =>
          resolveDatabaseKey(
            keyStore,
            fillSecureRandomBytes,
            async () => firstInstallState,
          ),
      );
      if (pending) {
        const owner = guardPendingCanonicalStartup(pending, retire => {
          retireOpenedDatabase = retire;
        });
        let records: RecordRepository | undefined;
        records = await finishCanonicalLocalStartup(
          pending,
          owner,
          () => database === owner,
          state === 'present' ? migration.report : undefined,
          enter,
          {
            isAdopted: () =>
              database === owner &&
              records !== undefined &&
              currentRepository === records,
            registerStop: retainRemovalCleanup,
          },
        );
        database = owner;
        return records;
      }
      let repositoryOwner: DB | undefined;
      enter('generic-key');
      const records = await openEncryptedStorage({
        name: DATABASE_NAME,
        keyStore,
        randomBytes: fillSecureRandomBytes,
        databaseFileState: () => Promise.resolve(state),
        observeUpgrade: migration.report,
        openDatabase(name, encryptionKey, allowCreate = true) {
          enter('migration');
          repositoryOwner = guardCanonicalConnection(
            open({
              name,
              location: IOS_LIBRARY_PATH,
              encryptionKey,
              failOnCreate: !allowCreate,
            }),
            retire => {
              retireOpenedDatabase = retire;
            },
          );
          database = repositoryOwner;
          return repositoryOwner;
        },
      });
      if (!repositoryOwner)
        throw new Error('The encrypted database is not open.');
      const owner = repositoryOwner;
      enter('local-setup');
      let preparedRecords: RecordRepository | undefined;
      const adopted = () =>
        database === owner &&
        preparedRecords !== undefined &&
        currentRepository === preparedRecords;
      preparedRecords = await completeCanonicalLocalStorageSetup(
        owner,
        records,
        () => database === owner,
        () => database === owner,
        { canDrain: adopted, registerStop: retainRemovalCleanup },
      );
      return preparedRecords;
    })()
      .then(records => {
        timing?.('completed');
        openTrace?.('settled');
        if (database) attachReadableRecordList(records, database);
        currentRepository = records;
        noteStorageOpenOutcome(undefined);
        return records;
      })
      .catch(async error => {
        timing?.('failed');
        openTrace?.('failed');
        reportSecureDatabaseOpenFailure(error);
        noteStorageOpenOutcome(step);
        // Also retire a tracker installed before a later publication callback failed.
        stopRemovalTracking?.();
        database = null;
        currentRepository = null;
        if (retireOpenedDatabase) {
          try {
            await retireOpenedDatabase();
          } catch {
            // Report successor refusal without replacing the original failure.
            noteCanonicalRetirementUnconfirmed();
            throw error;
          }
        }
        opening = null;
        throw error;
      })
      .finally(migration.retire);
  }
  return opening;
}

export const readIsolatedOverview = createSecureOverviewReader(
  openLocalStorage,
  () => database,
  async () => validOverviewDatabaseKey(await keyStore.getSecret()),
  DATABASE_NAME,
);
export async function openLocalAgentMemoryDatabase(): Promise<SqlDatabase> {
  await openLocalStorage();
  if (!database) throw new Error('The encrypted database is not open.');
  return agentMemoryDatabaseFacade(database);
}
export function isCurrentLocalAgentMemoryDatabase(owner: SqlDatabase): boolean {
  return (
    database !== null &&
    opening !== null &&
    agentMemoryDatabaseFacade(database) === owner
  );
}

export function isCurrentLocalRecordRepository(
  records: RecordRepository,
): boolean {
  return database !== null && currentRepository === records;
}

export async function openLocalAppointmentRepository(): Promise<AppointmentRepository> {
  const records = await openLocalStorage();
  if (!database) throw new Error('The encrypted database is not open.');
  const repository = createAppointmentRepository(records, database);
  return bindAppointmentRepositoryOwner(
    withAppointmentChangeEvents(repository),
    records,
    () => isCurrentLocalRecordRepository(records),
  );
}
export async function hasDatabaseKey(): Promise<boolean> {
  return (await keyStore.getSecret()) !== null;
}
export async function prepareDatabaseForBackup(): Promise<void> {
  await openLocalStorage();
  await migrateDatabaseKeyForBackup();
  if (!database) throw new Error('The encrypted database is not open.');
  await database.execute('SELECT count(*) AS schema_count FROM sqlite_master');
  if (!(await isDatabaseKeyBackupEligible())) {
    throw new Error(
      'The database key is not eligible for encrypted device restore.',
    );
  }
}
export async function getCipherVersion(): Promise<string | null> {
  if (!database) throw new Error('The database is not open.');
  const result = await database.execute('PRAGMA cipher_version');
  const value = result.rows[0]?.cipher_version;
  return typeof value === 'string' ? value : null;
}

export async function verifyWrongKeyRejected(): Promise<boolean> {
  const key = await keyStore.getSecret();
  if (key === null) return false;
  const { verifyDatabaseRejectsWrongKey } =
    await import('./secureDatabaseVerification');
  return verifyDatabaseRejectsWrongKey(DATABASE_NAME, key);
}

export async function prepareLegacyStorageForE2e(
  record: object,
): Promise<void> {
  if (!isSQLCipher())
    throw new Error('The native SQLite build does not include SQLCipher.');
  const key = await resolveDatabaseKey(keyStore, fillSecureRandomBytes, () =>
    getDatabaseFileState(DATABASE_NAME, IOS_LIBRARY_PATH),
  );
  const legacyDatabase = open({
    name: DATABASE_NAME,
    location: IOS_LIBRARY_PATH,
    encryptionKey: key,
  });
  await legacyDatabase.execute(
    'CREATE TABLE records (record_type TEXT NOT NULL, payload_json TEXT NOT NULL)',
  );
  await legacyDatabase.execute(
    'INSERT INTO records (record_type, payload_json) VALUES (?, ?)',
    ['source_record', JSON.stringify(record)],
  );
  await legacyDatabase.execute('PRAGMA user_version = 0');
  await legacyDatabase.closeAsync();
}
