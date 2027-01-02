import { restoreICloudBackup } from '../iCloudBackupRestore';
import {
  codeOf,
  deviceKey,
  installed,
  prepared,
  setup,
  snapshotKey,
} from '../testSupport/iCloudBackupRestoreTestSupport';
import { t } from '../../i18n';
import { restoreFailureMessage } from '../iCloudBackupRestoreCopy';

jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));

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
    'remove consents',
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
