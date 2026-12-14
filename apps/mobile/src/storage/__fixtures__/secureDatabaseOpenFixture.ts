jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
  openAppCanonicalDatabase: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    WHEN_UNLOCKED: 'unlocked',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device',
  },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(async ({ service }: { service: string }) =>
    service.includes('initialization')
      ? { username: 'state', password: 'ready' }
      : { username: 'database', password: 'a'.repeat(64) },
  ),
  setGenericPassword: jest.fn(async () => true),
}));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(async () => 'present'),
  isDatabaseKeyBackupEligible: jest.fn(async () => false),
  migrateDatabaseKeyForBackup: jest.fn(async () => {}),
}));
let mockFailPostOpen = true;
jest.mock('../visitQuestionPeriods', () => {
  const actual = jest.requireActual('../visitQuestionPeriods');
  return {
    ...actual,
    async setupVisitQuestionPeriods(...args: unknown[]) {
      if (mockFailPostOpen) {
        mockFailPostOpen = false;
        throw new Error('Synthetic post-open setup failure.');
      }
      return actual.setupVisitQuestionPeriods(...args);
    },
  };
});

export function freshSecureDatabaseOpenFixture(failPostOpen = false) {
  let result!: ReturnType<typeof secureDatabaseOpenFixture>;
  jest.isolateModules(() => {
    result = secureDatabaseOpenFixture(failPostOpen);
  });
  return result;
}

/** Load the same driver controls inside a caller-owned module isolation. */
export function secureDatabaseOpenFixture(failPostOpen = false) {
  let result!: {
    storage: typeof import('../secureDatabase');
    health: typeof import('../workoutStepAnchorContract');
    backup: typeof import('../../backup/backupSupport');
    fileState: jest.MockedFunction<
      typeof import('../../backup/nativeBackupMigration').getDatabaseFileState
    >;
    readKeychain: jest.MockedFunction<
      typeof import('react-native-keychain').getGenericPassword
    >;
    writeKeychain: jest.MockedFunction<
      typeof import('react-native-keychain').setGenericPassword
    >;
    open: jest.MockedFunction<typeof import('@op-engineering/op-sqlite').open>;
    openNative: jest.MockedFunction<
      typeof import('@op-engineering/op-sqlite').openAppCanonicalDatabase
    >;
  };
  mockFailPostOpen = failPostOpen;
  const driver =
    require('@op-engineering/op-sqlite') as typeof import('@op-engineering/op-sqlite');
  result = {
    storage: require('../secureDatabase') as typeof import('../secureDatabase'),
    health:
      require('../workoutStepAnchorContract') as typeof import('../workoutStepAnchorContract'),
    backup:
      require('../../backup/backupSupport') as typeof import('../../backup/backupSupport'),
    fileState: jest.mocked(
      require('../../backup/nativeBackupMigration').getDatabaseFileState,
    ),
    readKeychain: jest.mocked(
      require('react-native-keychain').getGenericPassword,
    ),
    writeKeychain: jest.mocked(
      require('react-native-keychain').setGenericPassword,
    ),
    open: jest.mocked(driver.open),
    openNative: jest.mocked(driver.openAppCanonicalDatabase),
  };
  return result;
}
