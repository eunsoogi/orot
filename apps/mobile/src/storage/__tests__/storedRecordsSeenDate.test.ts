import type { syntheticKeychain } from '../../../test-support/keychainMock';
import { deferred } from '../../../test-support/deferred';
import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';

declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { join, relative } = require('node:path') as {
  join(...paths: string[]): string;
  relative(from: string, to: string): string;
};

type Keychain = ReturnType<typeof syntheticKeychain>;
type SeenDate = typeof import('../storedRecordsSeenDate');

const SERVICE = 'com.orot.mobile.stored-records-seen-date.v1';
const KEY_SERVICE = 'com.orot.mobile.database-encryption-key.v1';
let keychain: Keychain;
let seen: SeenDate;

/** A new app run: module memory is empty and the Keychain items remain. */
function relaunch() {
  jest.resetModules();
  jest.doMock('react-native-keychain', () => keychain.module);
  seen = require('../storedRecordsSeenDate');
}
const settle = () => seen.readStoredRecordsSeenDate();
const read = async (found: boolean) => {
  seen.observeStoredRecordsRead()(found);
  await settle();
};
const store = (password: string, account = 'date') =>
  keychain.items.set(SERVICE, { account, password });
const stored = () => keychain.items.get(SERVICE);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 7, 23, 59) });
  keychain = jest
    .requireActual<typeof import('../../../test-support/keychainMock')>(
      '../../../test-support/keychainMock',
    )
    .syntheticKeychain();
  keychain.items.set(KEY_SERVICE, { account: 'database', password: 'key' });
  relaunch();
});
afterEach(() => {
  // No operation may reach an item other than the date.
  for (const [options] of [
    ...keychain.module.getGenericPassword.mock.calls,
    ...keychain.module.resetGenericPassword.mock.calls,
    ...keychain.module.setGenericPassword.mock.calls.map(call => [call[2]]),
  ])
    expect(options?.service).toBe(SERVICE);
  expect(keychain.items.get(KEY_SERVICE)?.password).toBe('key');
  jest.useRealTimers();
});

test('a read that returned a record stores only the local date, on this device', async () => {
  await read(true);
  expect(keychain.module.setGenericPassword.mock.calls).toEqual([
    // Exact options: any `cloudSync` value would synchronize the item.
    ['date', '2026-12-07', { service: SERVICE, accessible: 'device-only' }],
  ]);
});

test('a read without a stored record never reaches the Keychain', async () => {
  seen.observeStoredRecordsRead()(false);
  expect(keychain.module.getGenericPassword).not.toHaveBeenCalled();
  await settle();
  expect(stored()).toBeUndefined();
});

test('one write a day, and later reads that day never query the Keychain', async () => {
  await read(true);
  keychain.module.getGenericPassword.mockClear();
  for (let i = 0; i < 5; i++) seen.observeStoredRecordsRead()(true);
  await Promise.resolve();
  expect(keychain.module.getGenericPassword).not.toHaveBeenCalled();
  relaunch();
  await read(true);
  expect(keychain.module.setGenericPassword).toHaveBeenCalledTimes(1);
  jest.setSystemTime(new Date(2026, 11, 8, 0, 1));
  await read(true);
  expect(stored()?.password).toBe('2026-12-08');
  expect(keychain.module.setGenericPassword).toHaveBeenCalledTimes(2);
});

test('a stored date later than today is replaced by the next read', async () => {
  store('2027-01-01');
  await read(true);
  expect(stored()?.password).toBe('2026-12-07');
});

test.each(['getGenericPassword', 'setGenericPassword'] as const)(
  'a failed %s is silent and is not repeated for every read',
  async operation => {
    keychain.module[operation].mockRejectedValueOnce(new Error('locked'));
    expect(() => seen.observeStoredRecordsRead()(true)).not.toThrow();
    await settle();
    keychain.module.getGenericPassword.mockClear();
    seen.observeStoredRecordsRead()(true);
    await Promise.resolve();
    expect(keychain.module.getGenericPassword).not.toHaveBeenCalled();
    expect(keychain.module.setGenericPassword).toHaveBeenCalledTimes(
      operation === 'setGenericPassword' ? 1 : 0,
    );
  },
);

test('a slow Keychain never holds the read that reports records', () => {
  keychain.module.getGenericPassword.mockReturnValue(
    new Promise<never>(() => {}),
  );
  expect(seen.observeStoredRecordsRead()(true)).toBeUndefined();
});

test.each([
  ['a missing', undefined],
  ['an impossible', '2026-02-30'],
  ['a timestamped', '2026-12-07T10:00:00Z'],
  ['an empty', ''],
  ['a future', '2026-12-08'],
])('%s date is not offered for display', async (_, value) => {
  if (value !== undefined) store(value);
  await expect(seen.readStoredRecordsSeenDate()).resolves.toBeUndefined();
});

test('a valid date is offered as its local calendar day, and a failure is silent', async () => {
  store('2026-12-07');
  await expect(seen.readStoredRecordsSeenDate()).resolves.toEqual(
    new Date(2026, 11, 7),
  );
  keychain.module.getGenericPassword.mockRejectedValueOnce(new Error('x'));
  await expect(seen.readStoredRecordsSeenDate()).resolves.toBeUndefined();
});

test('deleting everything removes the date first and ignores reads that overlap it', async () => {
  await read(true);
  const before = seen.observeStoredRecordsRead();
  let during!: (found: boolean) => void;
  await seen.withStoredRecordsSeenDateRemoved(async () => {
    expect(stored()).toBeUndefined();
    during = seen.observeStoredRecordsRead();
    before(true);
    during(true);
  });
  before(true);
  during(true);
  await settle();
  expect(stored()).toBeUndefined();
});

test('a failed deletion rejects as before, and the next read stores the date again', async () => {
  await read(true);
  await expect(
    seen.withStoredRecordsSeenDateRemoved(async () => {
      throw new Error('deletion failed');
    }),
  ).rejects.toThrow('deletion failed');
  expect(stored()).toBeUndefined();
  await read(true);
  expect(stored()?.password).toBe('2026-12-07');
});

test('a failed removal neither stops nor changes the deletion', async () => {
  keychain.module.resetGenericPassword.mockRejectedValueOnce(new Error('x'));
  await expect(
    seen.withStoredRecordsSeenDateRemoved(async () => 'deleted'),
  ).resolves.toBe('deleted');
});

test('a removal follows a write already under way', async () => {
  const slow = deferred<void>();
  const write = keychain.module.setGenericPassword.getMockImplementation()!;
  keychain.module.setGenericPassword.mockImplementationOnce(async (...args) => {
    await slow.promise;
    return write(...args);
  });
  seen.observeStoredRecordsRead()(true);
  while (!keychain.module.setGenericPassword.mock.calls.length)
    await Promise.resolve();
  const removed = seen.forgetStoredRecordsSeenDate();
  slow.resolve();
  await removed;
  expect(stored()).toBeUndefined();
});

test('only the named reads, removals and the recovery line use the date', () => {
  const root = join(__dirname, '../..');
  const users = maintainedSourceFiles(root)
    .filter(path =>
      readFileSync(path, 'utf8').includes("storedRecordsSeenDate'"),
    )
    .map(path => relative(root, path))
    .sort();
  // Backup, restore, key, startup, log and diagnostic modules never do.
  expect(users).toEqual([
    'appEntry/useStoredRecordsSeenLine.ts',
    'generatedReports/certifiedRecentMaterialPage.ts',
    'memory/removeAllLocalDataWithMemory.ts',
    'routes/recentSourceReader.ts',
    'storage/freshLocalStorage.ts',
    'storage/secureOverviewSelectedChartRead.ts',
  ]);
});
