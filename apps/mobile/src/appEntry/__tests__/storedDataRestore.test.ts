import { CURRENT_SCHEMA_VERSION } from '@orot/storage';
import { t } from '../../i18n';
import { ICloudBackupRestoreError } from '../../backup/iCloudBackupRestoreNative';
import {
  iCloudStoredDataRestore,
  StoredDataRestoreError,
  type StoredDataRestoreDependencies,
} from '../storedDataRestore';

const offer = (snapshotID: string, createdAt: number) => ({
  snapshotID,
  createdAt,
  deviceLabel: 'iPhone',
  schemaVersion: 22,
  totalCipherSize: 2048,
  keyID: `key-${snapshotID}`,
  keyAvailable: true,
});
const installed = {
  placedFiles: 1,
  unchangedFiles: 0,
  movedAsideFiles: 0,
  skippedFiles: 3,
  preserved: false,
  consentsRemoved: false,
};

function setup(overrides: Partial<StoredDataRestoreDependencies> = {}) {
  const native = {
    restoreOffers: jest.fn(async () => [offer('old', 1), offer('new', 2)]),
    hasRestoreKey: jest.fn(async () => true),
    prepareRestore: jest.fn(),
    installRestore: jest.fn(),
    discardRestore: jest.fn(),
    conditions: jest.fn(async () => ({ network: 'wifi' })),
  };
  const dependencies: StoredDataRestoreDependencies = {
    native,
    hasDatabaseKey: jest.fn(async () => true),
    availability: jest.fn(async () => 'available'),
    restore: jest.fn(async () => installed),
    notify: jest.fn(async () => {}),
    ...overrides,
  };
  return {
    native,
    dependencies,
    restore: iCloudStoredDataRestore(dependencies),
  };
}

const messageOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) =>
      error instanceof StoredDataRestoreError ? error.message : 'other',
  );

test('restores the newest backup and reports kept and skipped files', async () => {
  const { restore, dependencies } = setup();
  const onStage = jest.fn();
  await restore.run(onStage);
  expect(dependencies.restore).toHaveBeenCalledWith('new', {
    allowsCellularAccess: false,
    onStage,
  });
  expect(dependencies.notify).toHaveBeenCalledWith([
    t('restore.success.skippedNote', { count: 3 }),
  ]);
});

test('reports that the consents of the backup were left out', async () => {
  const { restore, dependencies } = setup({
    restore: jest.fn(async () => ({
      ...installed,
      skippedFiles: 0,
      consentsRemoved: true,
    })),
  });
  await restore.run();
  expect(dependencies.notify).toHaveBeenCalledWith([
    t('restore.success.consentNote'),
  ]);
});

test('a missing backup key is reported before a download', async () => {
  const { restore, native, dependencies } = setup();
  native.hasRestoreKey.mockResolvedValue(false);
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.keyUnavailable'),
  );
  expect(dependencies.restore).not.toHaveBeenCalled();
});

test('a signed-out iCloud account is reported', async () => {
  const { restore, native } = setup();
  native.restoreOffers.mockRejectedValue({ code: 'icloudSignedOut' });
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.icloudSignedOut'),
  );
});

test('no backup and other failures are reported with their reason', async () => {
  const { restore, native, dependencies } = setup();
  native.restoreOffers.mockResolvedValueOnce([]);
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.noBackup'),
  );
  jest
    .mocked(dependencies.restore)
    .mockRejectedValueOnce(new ICloudBackupRestoreError('newerSchema'));
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.newerSchema'),
  );
});

test('a newer offer is rejected before checking the key or network', async () => {
  const { restore, native, dependencies } = setup();
  native.restoreOffers.mockResolvedValue([
    { ...offer('newer', 1), schemaVersion: CURRENT_SCHEMA_VERSION + 1 },
  ]);
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.newerSchema'),
  );
  expect(native.hasRestoreKey).not.toHaveBeenCalled();
  expect(native.conditions).not.toHaveBeenCalled();
  expect(dependencies.restore).not.toHaveBeenCalled();
});

test('without a network the restore stops before a download', async () => {
  const { restore, native, dependencies } = setup();
  native.conditions.mockResolvedValue({ network: 'none' });
  await expect(messageOf(restore.run())).resolves.toBe(
    t('restore.failed.network'),
  );
  expect(dependencies.restore).not.toHaveBeenCalled();
});

test('it is offered only where it can help', async () => {
  const { restore, dependencies } = setup();
  await expect(restore.available?.('file-missing')).resolves.toBe(true);
  await expect(restore.available?.('key-missing')).resolves.toBe(false);
  await expect(restore.available?.('partial')).resolves.toBe(true);
  jest.mocked(dependencies.hasDatabaseKey).mockResolvedValue(false);
  await expect(restore.available?.('partial')).resolves.toBe(false);
  jest
    .mocked(dependencies.availability)
    .mockResolvedValue('unavailableInBuild');
  await expect(restore.available?.('file-missing')).resolves.toBe(false);
});
