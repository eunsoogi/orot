import type { SqlDatabase } from '@orot/storage';
import {
  restoreICloudBackup,
  type ICloudBackupRestoreDependencies,
} from '../iCloudBackupRestore';
import { t } from '../../i18n';
import { restoreFailureMessage } from '../iCloudBackupRestoreCopy';
import { ICloudBackupRestoreError } from '../iCloudBackupRestoreNative';

jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));

const snapshotKey = 'ab'.repeat(32);
const deviceKey = 'cd'.repeat(32);
const prepared = {
  token: 'token-1',
  directory: '/container/ICloudBackup/Restore/token-1',
  snapshotName: 'database-snapshot.db',
  restoredName: 'database-restored.db',
  key: snapshotKey,
  schemaVersion: 22,
};
const installed = {
  placedFiles: 4,
  unchangedFiles: 1,
  movedAsideFiles: 1,
  skippedFiles: 0,
  preserved: true,
};

function fakeDatabase(version = 22, log: string[] = []): SqlDatabase {
  return {
    execute: jest.fn(async (sql: string) => {
      log.push(sql);
      if (sql.endsWith('user_version'))
        return { rows: [{ user_version: version }] };
      if (sql === 'PRAGMA quick_check')
        return { rows: [{ quick_check: 'ok' }] };
      return { rows: [] };
    }),
    closeAsync: jest.fn(async () => {
      log.push('close');
    }),
  } as unknown as SqlDatabase;
}

function setup(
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
  };
  const create = jest.fn(() => {
    log.push('create');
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
    driver: { create, openExisting },
    currentSchemaVersion: 22,
    ...overrides,
  };
  return { native, dependencies, log, create, openExisting };
}

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) =>
      error instanceof ICloudBackupRestoreError ? error.code : 'other',
  );

test('imports under the device key in the restore folder, then installs', async () => {
  const { dependencies, log, create, native } = setup();
  await expect(
    restoreICloudBackup(
      'snap-1',
      { allowsCellularAccess: false },
      dependencies,
    ),
  ).resolves.toEqual(installed);
  expect(native.prepareRestore).toHaveBeenCalledWith('snap-1', {
    userInitiated: true,
    allowsCellularAccess: false,
    maxSchemaVersion: 22,
  });
  expect(create).toHaveBeenCalledWith(
    prepared.directory,
    'database-restored.db',
    deviceKey,
  );
  expect(log).toEqual([
    'key',
    'prepare',
    'create',
    `ATTACH DATABASE '${prepared.directory}/database-snapshot.db' AS orot_icloud_restore_snapshot KEY '${snapshotKey}'`,
    'PRAGMA orot_icloud_restore_snapshot.user_version',
    "SELECT sqlcipher_export('main', 'orot_icloud_restore_snapshot')",
    'PRAGMA main.user_version = 22',
    'DETACH DATABASE orot_icloud_restore_snapshot',
    'close',
    'openExisting',
    'PRAGMA cipher_integrity_check',
    'PRAGMA quick_check',
    'PRAGMA main.user_version',
    'close',
    'install',
  ]);
  expect(native.discardRestore).not.toHaveBeenCalled();
});

test('an existing database stops the restore before the key or a download', async () => {
  const { dependencies, log } = setup({
    databaseFileState: jest.fn(async () => 'present' as const),
  });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('databasePresent');
  expect(log).toEqual([]);
});

test('a key that cannot be settled safely stops before a download', async () => {
  const { dependencies, log } = setup({
    databaseKey: jest.fn(async () => {
      throw new Error('ExistingDatabaseKeyMissingError');
    }),
  });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('failed');
  expect(log).toEqual([]);
});

test('a backup from a newer app version is discarded without an import', async () => {
  const { dependencies, log } = setup({ currentSchemaVersion: 21 });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('newerSchema');
  expect(log).toEqual(['key', 'prepare', 'discard']);
});

test('native code refuses a newer or damaged backup before the payload, with its own code', async () => {
  for (const code of ['newerSchema', 'damaged'] as const) {
    const { dependencies, native, log } = setup({ currentSchemaVersion: 21 });
    native.prepareRestore.mockRejectedValueOnce({ code });
    await expect(
      codeOf(
        restoreICloudBackup('s', { allowsCellularAccess: true }, dependencies),
      ),
    ).resolves.toBe(code);
    expect(native.prepareRestore).toHaveBeenCalledWith('s', {
      userInitiated: true,
      allowsCellularAccess: true,
      maxSchemaVersion: 21,
    });
    expect(log).toEqual(['key']); // nothing prepared, imported or installed
    // Each has its own message, not the generic "try again later" one.
    expect(restoreFailureMessage(code)).toBe(t(`restore.failed.${code}`));
    expect(restoreFailureMessage(code)).not.toBe(
      t('restore.failed.body', { code }),
    );
  }
});

test('a snapshot that fails the import check is discarded as damaged', async () => {
  const { dependencies, log } = setup({}, 21);
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('damaged');
  expect(log).toContain('discard');
  expect(log).not.toContain('install');
  expect(log).toContain('DETACH DATABASE orot_icloud_restore_snapshot');
});

test('a database that appeared during the import is never replaced', async () => {
  const states = ['missing', 'present'] as const;
  const { dependencies, log } = setup({
    databaseFileState: jest.fn(async () => states[log.length ? 1 : 0]),
  });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('databasePresent');
  expect(log.at(-1)).toBe('discard');
});

test('native failure codes pass through', async () => {
  const { dependencies, native } = setup();
  native.prepareRestore.mockRejectedValueOnce({ code: 'keyUnavailable' });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: true }, dependencies),
    ),
  ).resolves.toBe('keyUnavailable');
  native.installRestore.mockRejectedValueOnce({ code: 'deviceStorage' });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: true }, dependencies),
    ),
  ).resolves.toBe('deviceStorage');
  // A placement that could not be fully undone says so instead of "unchanged".
  native.installRestore.mockRejectedValueOnce({ code: 'stoppedPartway' });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: true }, dependencies),
    ),
  ).resolves.toBe('stoppedPartway');
});

test('without the restore bridge nothing is read', async () => {
  const { dependencies, log } = setup({ native: undefined });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('unavailableInBuild');
  expect(dependencies.databaseFileState).not.toHaveBeenCalled();
  expect(log).toEqual([]);
});
