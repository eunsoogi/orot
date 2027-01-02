import type { DB } from '../officialDatabaseClient';
import { syntheticKeychain } from '../../../test-support/keychainMock';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';

/* One simulated iPhone for the real secure open, first-run path and
 * migrations: a synthetic Keychain, the state of the database file, and a
 * native driver over real SQLite. Import it before the code under test. It
 * outlives `jest.isolateModules`, so a test can start the app again on it. */

export const KEY_SERVICE = 'com.orot.mobile.database-encryption-key.v1';
export const MARKER_SERVICE = 'com.orot.mobile.database-initialization.v1';
export const SURVIVING_KEY = 'ab'.repeat(32);

const { items, module: keychain } = syntheticKeychain();
type Stored = ReturnType<typeof openSqliteTestDatabase>;
type FileState = 'present' | 'missing' | 'partial';

const mockDevice = {
  items,
  keychain,
  fileState: 'missing' as FileState,
  /** The open database file, and those moved aside instead of deleted. */
  stored: undefined as Stored | undefined,
  aside: [] as (Stored | undefined)[],
  open: jest.fn(),
  openNative: jest.fn(),
  getDatabaseFileState: jest.fn(),
  setDatabaseAsideWithoutKey: jest.fn(),
};
export const device = mockDevice;

jest.mock('../officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic-library',
  isSQLCipher: () => true,
  open: mockDevice.open,
  openAppCanonicalDatabase: mockDevice.openNative,
}));
jest.mock('../deviceKeychain', () => ({
  ...mockDevice.keychain,
  ACCESSIBLE: { WHEN_UNLOCKED: 'u', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'd' },
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: mockDevice.getDatabaseFileState,
  setDatabaseAsideWithoutKey: mockDevice.setDatabaseAsideWithoutKey,
  isDatabaseKeyBackupEligible: jest.fn(async () => true),
  migrateDatabaseKeyForBackup: jest.fn(async () => 'alreadyEligible'),
}));

/** The native factory: it opens an existing file only with its key, creates
 * one only under the pending marker, and marks it ready on publication. */
async function openNative(mode?: string) {
  if (!items.has(KEY_SERVICE)) return null;
  if (mode === 'first-install') {
    if (items.get(MARKER_SERVICE)?.password !== 'pending')
      throw 'Canonical first-run marker unavailable';
    if (device.fileState !== 'missing') throw 'Canonical file already exists';
    device.stored = openSqliteTestDatabase(':memory:');
    device.fileState = 'present';
  }
  if (!device.stored) return null;
  return {
    connection: settledTestConnection(device.stored.database) as DB,
    isCurrent: () => true,
    publish: () => {
      items.set(MARKER_SERVICE, { account: 'state', password: 'ready' });
      return true;
    },
    releaseAfterClose: () => true,
  };
}

export function setKey(password = SURVIVING_KEY) {
  items.set(KEY_SERVICE, { account: 'database', password });
}
export function setMarker(password: 'pending' | 'ready' | null) {
  if (password === null) items.delete(MARKER_SERVICE);
  else items.set(MARKER_SERVICE, { account: 'state', password });
}

/** Back to a new container with the key and the ready marker that iOS keeps
 * after the app is deleted. Call after `jest.clearAllMocks`. */
export function resetDevice() {
  device.stored?.close();
  device.aside.forEach((database) => database?.close());
  device.stored = undefined;
  device.aside = [];
  device.fileState = 'missing';
  items.clear();
  setKey();
  setMarker('ready');
  device.openNative.mockImplementation(openNative);
  device.getDatabaseFileState.mockImplementation(async () => device.fileState);
  // The native module reads the key itself directly before it moves anything.
  device.setDatabaseAsideWithoutKey.mockImplementation(async () => {
    if (items.has(KEY_SERVICE)) return false;
    if (device.fileState === 'present') device.aside.push(device.stored);
    device.stored = undefined;
    device.fileState = 'missing';
    return true;
  });
}
