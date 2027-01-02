jest.mock('../officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
  openAppCanonicalDatabase: jest.fn(),
}));
jest.mock('../deviceKeychain', () =>
  require('../../../test-support/keychainMock').readyDatabaseKeychainMock(),
);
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
      typeof import('../deviceKeychain').getGenericPassword
    >;
    writeKeychain: jest.MockedFunction<
      typeof import('../deviceKeychain').setGenericPassword
    >;
    open: jest.MockedFunction<typeof import('../officialDatabaseClient').open>;
    openNative: jest.MockedFunction<
      typeof import('../officialDatabaseClient').openAppCanonicalDatabase
    >;
  };
  mockFailPostOpen = failPostOpen;
  const driver =
    require('../officialDatabaseClient') as typeof import('../officialDatabaseClient');
  result = {
    storage: require('../secureDatabase') as typeof import('../secureDatabase'),
    health:
      require('../workoutStepAnchorContract') as typeof import('../workoutStepAnchorContract'),
    backup:
      require('../../backup/backupSupport') as typeof import('../../backup/backupSupport'),
    fileState: jest.mocked(
      require('../../backup/nativeBackupMigration').getDatabaseFileState,
    ),
    readKeychain: jest.mocked(require('../deviceKeychain').getGenericPassword),
    writeKeychain: jest.mocked(require('../deviceKeychain').setGenericPassword),
    open: jest.mocked(driver.open),
    openNative: jest.mocked(driver.openAppCanonicalDatabase),
  };
  return result;
}
