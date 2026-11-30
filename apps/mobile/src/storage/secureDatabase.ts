import type { NativeSettledTransaction } from './nativeTransactionSettlement';
import { manualDeletionNativeDiagnostics } from './manualDeletionNativeDiagnostics';
import { createSecureOverviewReader } from './secureOverviewReader';
import {
  guardedNativeDatabase,
  aliasProtectedReadEpoch,
} from './protectedReadEpoch';
import { observeSharedDatabase } from './sharedDatabaseDiagnostics';
import { IOS_LIBRARY_PATH, isSQLCipher, open } from '@op-engineering/op-sqlite';
import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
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
import { setupVisitQuestionPeriods } from './visitQuestionPeriods';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import { createSymptomSummaryStorage } from './symptomSummaryStorage';
import { bindProtectedLocalRepositories } from './workoutStepAnchorContract';
const DATABASE_NAME = 'orot-secure.db';
const KEYCHAIN_SERVICE = 'com.orot.mobile.database-encryption-key.v1';
const KEYCHAIN_ACCOUNT = 'database';
const INITIALIZATION_SERVICE = 'com.orot.mobile.database-initialization.v1';
const INITIALIZATION_ACCOUNT = 'state';

const keyStore = {
  async getSecret() {
    const credentials = await getGenericPassword({ service: KEYCHAIN_SERVICE });
    return credentials === false ? null : credentials.password;
  },
  async setSecret(secret: string) {
    const result = await setGenericPassword(KEYCHAIN_ACCOUNT, secret, {
      service: KEYCHAIN_SERVICE,
      accessible: ACCESSIBLE.WHEN_UNLOCKED,
    });
    if (result === false) {
      throw new Error('The database key could not be saved to Keychain.');
    }
  },
  async getDatabaseInitializationState() {
    const state = await getGenericPassword({ service: INITIALIZATION_SERVICE });
    if (state === false) return null;
    if (state.username !== INITIALIZATION_ACCOUNT) {
      throw new Error('The database initialization state is invalid.');
    }
    if (state.password !== 'pending' && state.password !== 'ready') {
      throw new Error('The database initialization state is invalid.');
    }
    return state.password;
  },
  async setDatabaseInitializationState(state: 'pending' | 'ready') {
    // Device-only state prevents a restored key from inheriting permission to create a missing database.
    const result = await setGenericPassword(INITIALIZATION_ACCOUNT, state, {
      service: INITIALIZATION_SERVICE,
      accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    if (result === false) {
      throw new Error('The database initialization state could not be saved.');
    }
  },
};

function fillSecureRandomBytes(target: Uint8Array): void {
  const source = (
    globalThis as unknown as {
      crypto?: { getRandomValues?: <T extends ArrayBufferView>(value: T) => T };
    }
  ).crypto;
  if (!source || typeof source.getRandomValues !== 'function') {
    throw new Error('A secure random source is unavailable.');
  }
  source.getRandomValues(target);
}

let database: DB | null = null;
let opening: Promise<RecordRepository> | null = null;
export function openLocalStorage(): Promise<RecordRepository> {
  if (!isSQLCipher()) {
    return Promise.reject(
      new Error('The native SQLite build does not include SQLCipher.'),
    );
  }
  if (!opening) {
    let retireOpenedDatabase: (() => Promise<void>) | undefined;
    opening = (async () => {
      // If eligibility migration fails, retain the existing key path so the current device can still read its database.
      try {
        await migrateDatabaseKeyForBackup();
      } catch {
        // BackupStatusRecovery retries and reports this without rotating the SQLCipher key.
      }
      let repositoryOwner: DB | undefined;
      const records = await openEncryptedStorage({
        name: DATABASE_NAME,
        keyStore,
        randomBytes: fillSecureRandomBytes,
        databaseFileState: () =>
          getDatabaseFileState(DATABASE_NAME, IOS_LIBRARY_PATH),
        openDatabase(name, encryptionKey, allowCreate = true) {
          const connection = open({
            name,
            location: IOS_LIBRARY_PATH,
            encryptionKey,
            failOnCreate: !allowCreate,
          });
          const closeOwnedPhysical = Reflect.get(
            connection,
            'closeOwnedPhysical',
          ) as (() => Promise<void>) | undefined;
          // Retain this exact handle even if migrations or selection fail before
          // the repository is exposed. Only native physical retirement allows
          // the next caller to create a replacement primary.
          retireOpenedDatabase = async () => {
            if (typeof closeOwnedPhysical !== 'function')
              throw new Error('Native database closure is unavailable.');
            await closeOwnedPhysical.call(connection);
          };
          const nativeSettlement = Reflect.get(
            connection,
            'transactionWithSettlement',
          ) as NativeSettledTransaction | undefined;
          const selectOwnedTransactions = Reflect.get(
            connection,
            'selectOwnedTransactions',
          ) as (() => void) | undefined;
          if (
            typeof nativeSettlement !== 'function' ||
            typeof selectOwnedTransactions !== 'function' ||
            typeof closeOwnedPhysical !== 'function'
          ) {
            throw new Error('Native database settlement is unavailable.');
          }
          selectOwnedTransactions.call(connection);
          const guarded = guardedNativeDatabase(
            connection,
            manualDeletionNativeDiagnostics(),
            nativeSettlement.bind(connection),
          );
          database = observeSharedDatabase(guarded);
          aliasProtectedReadEpoch(guarded, database);
          repositoryOwner = database;
          return repositoryOwner;
        },
      });
      if (!repositoryOwner)
        throw new Error('The encrypted database is not open.');
      const owner = repositoryOwner;
      await owner.transaction(setupVisitQuestionPeriods);
      await createSymptomSummaryStorage(owner).list();
      return bindProtectedLocalRepositories(
        records,
        owner,
        () => database === owner,
      );
    })().catch(async error => {
      reportSecureDatabaseOpenFailure(error);
      database = null;
      if (retireOpenedDatabase) {
        // No caller may open a successor while retirement is pending or failed.
        try {
          await retireOpenedDatabase();
        } catch {
          throw error;
        }
      }
      opening = null;
      throw error;
    });
  }
  return opening;
}

export const readIsolatedOverview = createSecureOverviewReader(
  openLocalStorage,
  () => database,
  keyStore.getSecret,
  DATABASE_NAME,
);
/** Gives the agent-memory adapter access to the existing encrypted connection without exposing close/delete. */
export async function openLocalAgentMemoryDatabase(): Promise<SqlDatabase> {
  await openLocalStorage();
  if (!database) throw new Error('The encrypted database is not open.');
  return agentMemoryDatabaseFacade(database);
}

/** Compare the exact captured facade synchronously without opening storage. */
export function isCurrentLocalAgentMemoryDatabase(owner: SqlDatabase): boolean {
  return (
    database !== null &&
    opening !== null &&
    agentMemoryDatabaseFacade(database) === owner
  );
}

export async function openLocalAppointmentRepository(): Promise<AppointmentRepository> {
  const records = await openLocalStorage();
  if (!database) throw new Error('The encrypted database is not open.');
  const repository = createAppointmentRepository(records, database);
  return withAppointmentChangeEvents(repository);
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
  const credentials = await getGenericPassword({ service: KEYCHAIN_SERVICE });
  if (credentials === false) return false;
  const { verifyDatabaseRejectsWrongKey } =
    await import('./secureDatabaseVerification');
  return verifyDatabaseRejectsWrongKey(DATABASE_NAME, credentials.password);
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
