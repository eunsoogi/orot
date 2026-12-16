import { restoreICloudBackup } from '../iCloudBackupRestore';
import { codeOf, setup } from '../testSupport/iCloudBackupRestoreTestSupport';

jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));

const global = globalThis as { __orotForgetDerivedDatabaseKeys?: () => void };

afterEach(() => {
  delete global.__orotForgetDerivedDatabaseKeys;
});

test('a restore drops derived database keys before and after placing the file', async () => {
  const { dependencies, log } = setup();
  const forget = jest.fn(() => {
    log.push('forget-derived-keys');
  });
  global.__orotForgetDerivedDatabaseKeys = forget;
  await restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies);
  expect(log.slice(-3)).toEqual([
    'forget-derived-keys',
    'install',
    'forget-derived-keys',
  ]);
  // Only the placement step drops keys; the import uses its own staging file.
  expect(forget).toHaveBeenCalledTimes(2);
  expect(forget.mock.calls.every(call => call.length === 0)).toBe(true);
});

test('a failed placement still drops derived database keys', async () => {
  const { dependencies, log, native } = setup();
  global.__orotForgetDerivedDatabaseKeys = () =>
    log.push('forget-derived-keys');
  native.installRestore.mockRejectedValueOnce({ code: 'stoppedPartway' });
  await expect(
    codeOf(
      restoreICloudBackup('s', { allowsCellularAccess: false }, dependencies),
    ),
  ).resolves.toBe('stoppedPartway');
  expect(log.slice(-2)).toEqual(['forget-derived-keys', 'forget-derived-keys']);
});
