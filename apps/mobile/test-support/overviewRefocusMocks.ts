import './mocks/safeArea';
import type { fixture } from '../src/storage/testSupport/overviewRefocusSqliteFixture';

let mockReader: Awaited<ReturnType<typeof fixture>>['read'];
jest.mock('../src/storage/officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../src/storage/secureDatabase', () => {
  const original = jest.requireActual('../src/storage/secureDatabase');
  const mocked = Object.create(original);
  Object.defineProperty(mocked, 'readIsolatedOverview', {
    get: () => mockReader,
  });
  return mocked;
});
jest.mock('../src/routes/overview/readOverviewHeartWorkout', () => ({
  unavailableOverviewWorkout: { status: 'unavailable' },
  readOverviewHeartWorkout: jest.fn(async () => ({
    result: { status: 'unavailable' },
  })),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));

export function setOverviewRefocusReader(reader: typeof mockReader) {
  mockReader = reader;
}
