import { restoreICloudBackup } from '../iCloudBackupRestore';
import { codeOf, setup } from '../testSupport/iCloudBackupRestoreTestSupport';

jest.mock('../../storage/officialDatabaseClient', () => ({ open: jest.fn() }));

test('closes all staged database connections before placing the verified file', async () => {
  const { dependencies, log } = setup();
  await restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies);
  const closes = log.flatMap((item, index) =>
    item === 'close' ? [index] : [],
  );
  const install = log.indexOf('install');
  expect(closes).toHaveLength(3);
  expect(log.indexOf('copy encrypted')).toBeLessThan(closes[0]);
  expect(log.indexOf('remove consents')).toBeGreaterThan(closes[0]);
  expect(log.indexOf('remove consents')).toBeLessThan(closes[1]);
  expect(log.lastIndexOf('openExisting')).toBeGreaterThan(closes[1]);
  expect(log.indexOf('PRAGMA cipher_integrity_check')).toBeLessThan(closes[2]);
  expect(log.indexOf('PRAGMA quick_check')).toBeLessThan(closes[2]);
  expect(closes[2]).toBeLessThan(install);
});

test('failed placement still follows verified staged physical close', async () => {
  const { dependencies, log, native } = setup();
  native.installRestore.mockImplementationOnce(async () => {
    log.push('failed install');
    throw { code: 'stoppedPartway' };
  });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('stoppedPartway');
  const closes = log.flatMap((item, index) =>
    item === 'close' ? [index] : [],
  );
  expect(closes).toHaveLength(3);
  expect(closes[2]).toBeLessThan(log.indexOf('failed install'));
});
