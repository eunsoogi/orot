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
  let result!: {
    storage: typeof import('../secureDatabase');
    open: jest.MockedFunction<typeof import('@op-engineering/op-sqlite').open>;
    openNative: jest.MockedFunction<
      typeof import('@op-engineering/op-sqlite').openAppCanonicalDatabase
    >;
  };
  mockFailPostOpen = failPostOpen;
  jest.isolateModules(() => {
    const driver =
      require('@op-engineering/op-sqlite') as typeof import('@op-engineering/op-sqlite');
    result = {
      storage:
        require('../secureDatabase') as typeof import('../secureDatabase'),
      open: jest.mocked(driver.open),
      openNative: jest.mocked(driver.openAppCanonicalDatabase),
    };
  });
  return result;
}
