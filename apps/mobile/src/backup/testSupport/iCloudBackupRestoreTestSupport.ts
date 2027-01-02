import type { SqlDatabase } from '@orot/storage';
import type { ICloudBackupRestoreDependencies } from '../iCloudBackupRestore';
import { ICloudBackupRestoreError } from '../iCloudBackupRestoreNative';

/** Fixtures for the restore tests: a prepared snapshot and fakes that log
 * each native and database step in order. */
export const snapshotKey = 'ab'.repeat(32);
export const deviceKey = 'cd'.repeat(32);
export const prepared = {
  token: 'token-1',
  directory: '/container/ICloudBackup/Restore/token-1',
  snapshotName: 'database-snapshot.db',
  restoredName: 'database-restored.db',
  key: snapshotKey,
  schemaVersion: 22,
};
export const installed = {
  placedFiles: 4,
  unchangedFiles: 1,
  movedAsideFiles: 1,
  skippedFiles: 0,
  preserved: true,
  consentsRemoved: false,
};

function fakeDatabase(version = 22, log: string[] = []): SqlDatabase {
  return {
    // An empty database holds no consent; only the order of the step matters here.
    transaction: jest.fn(async (work: (tx: object) => Promise<void>) => {
      log.push('remove consents');
      await work({ execute: async () => ({ rows: [], rowsAffected: 0 }) });
    }),
    execute: jest.fn(async (sql: string) => {
      log.push(sql);
      if (sql.endsWith('user_version'))
        return { rows: [{ user_version: version }] };
      if (sql === 'PRAGMA quick_check')
        return { rows: [{ quick_check: 'ok' }] };
      return { rows: [] };
    }),
    copyEncryptedTo: jest.fn(async () => {
      log.push('copy encrypted');
    }),
    closeAsync: jest.fn(async () => {
      log.push('close');
    }),
  } as unknown as SqlDatabase;
}

export function setup(
  overrides: Partial<ICloudBackupRestoreDependencies> = {},
  version = 22,
) {
  const log: string[] = [];
  const native = {
    restoreOffers: jest.fn(),
    hasRestoreKey: jest.fn(),
    prepareRestore: jest.fn(async () => {
      log.push('prepare');
      return prepared;
    }),
    installRestore: jest.fn(async () => {
      log.push('install');
      return installed;
    }),
    discardRestore: jest.fn(async () => {
      log.push('discard');
    }),
    cancelRestore: jest.fn(async () => {
      log.push('cancel');
    }),
  };
  const openRestored = jest.fn(() => {
    log.push('openRestored');
    return fakeDatabase(version, log);
  });
  const openExisting = jest.fn(() => {
    log.push('openExisting');
    return fakeDatabase(version, log);
  });
  const dependencies: ICloudBackupRestoreDependencies = {
    native,
    databaseFileState: jest.fn(async () => 'missing' as const),
    databaseKey: jest.fn(async () => {
      log.push('key');
      return deviceKey;
    }),
    driver: { openRestored, openExisting },
    currentSchemaVersion: 22,
    ...overrides,
  };
  return { native, dependencies, log, openRestored, openExisting };
}

export const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) =>
      error instanceof ICloudBackupRestoreError ? error.code : 'other',
  );
