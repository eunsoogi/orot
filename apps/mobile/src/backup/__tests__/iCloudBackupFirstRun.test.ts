import {
  isFirstRunWithoutDatabase,
  lookUpFirstRunBackup,
} from '../iCloudBackupFirstRun';
import type { ICloudBackupRestoreNativeModule } from '../iCloudBackupRestoreNative';

const offer = (snapshotID: string, createdAt: number) => ({
  snapshotID,
  createdAt,
  deviceLabel: 'iPhone',
  schemaVersion: 22,
  totalCipherSize: 2048,
  keyID: 'aa',
  keyAvailable: true,
});

const native = (
  restoreOffers: () => Promise<unknown>,
): ICloudBackupRestoreNativeModule => ({
  restoreOffers: jest.fn(restoreOffers),
  hasRestoreKey: jest.fn(),
  prepareRestore: jest.fn(),
  installRestore: jest.fn(),
  discardRestore: jest.fn(),
});

describe('isFirstRunWithoutDatabase', () => {
  const check = (
    state: 'present' | 'missing' | 'partial',
    marker: 'pending' | 'ready' | null,
    key: boolean,
  ) =>
    isFirstRunWithoutDatabase({
      databaseFileState: async () => state,
      initializationState: async () => marker,
      hasDatabaseKey: async () => key,
    });

  test.each([
    ['a fresh install', 'missing', null, false, true],
    ['an interrupted first run', 'missing', 'pending', true, true],
    ['an existing database', 'present', 'ready', true, false],
    ['a lost database with a ready marker', 'missing', 'ready', true, false],
    ['a lost database with its key only', 'missing', null, true, false],
    ['leftover files without the database', 'partial', null, false, false],
  ] as const)('%s', async (_, state, marker, key, expected) => {
    await expect(check(state, marker, key)).resolves.toBe(expected);
  });

  test('an unreadable state leaves startup to report it', async () => {
    await expect(
      isFirstRunWithoutDatabase({
        databaseFileState: async () => {
          throw new Error('x');
        },
        initializationState: async () => null,
        hasDatabaseKey: async () => false,
      }),
    ).resolves.toBe(false);
  });
});

describe('lookUpFirstRunBackup', () => {
  test('offers the newest backup', async () => {
    const result = await lookUpFirstRunBackup({
      availability: async () => 'available',
      native: native(async () => [offer('old', 1), offer('new', 2)]),
    });
    expect(result).toEqual({ kind: 'found', offer: offer('new', 2) });
  });

  test.each(['icloudSignedOut', 'icloudRestricted', 'unavailableInBuild'])(
    '%s starts fresh without a lookup',
    async availability => {
      const module = native(async () => []);
      await expect(
        lookUpFirstRunBackup({
          availability: async () => availability,
          native: module,
        }),
      ).resolves.toEqual({ kind: 'proceed' });
      expect(module.restoreOffers).not.toHaveBeenCalled();
    },
  );

  test('no backup or no backup zone starts fresh', async () => {
    await expect(
      lookUpFirstRunBackup({
        availability: async () => 'available',
        native: native(async () => []),
      }),
    ).resolves.toEqual({ kind: 'proceed' });
    await expect(
      lookUpFirstRunBackup({
        availability: async () => 'available',
        native: native(() => Promise.reject({ code: 'zoneMissing' })),
      }),
    ).resolves.toEqual({ kind: 'proceed' });
  });

  test('a failed or malformed lookup asks to check again', async () => {
    await expect(
      lookUpFirstRunBackup({
        availability: async () => 'available',
        native: native(() => Promise.reject({ code: 'network' })),
      }),
    ).resolves.toEqual({ kind: 'checkFailed' });
    await expect(
      lookUpFirstRunBackup({
        availability: async () => 'network',
        native: native(async () => [{ snapshotID: 1 }]),
      }),
    ).resolves.toEqual({ kind: 'checkFailed' });
  });
});
