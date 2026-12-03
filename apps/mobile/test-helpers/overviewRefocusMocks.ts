import type { fixture } from '../src/storage/testSupport/overviewRefocusSqliteFixture';

let mockReader: Awaited<ReturnType<typeof fixture>>['read'];
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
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
jest.mock('../src/healthkit/commonObservations/importLocal', () => ({
  importLocalCommonObservations: jest.fn(),
}));
jest.mock('../src/healthkit/bloodPressure/importLocal', () => ({
  importLocalBloodPressure: jest.fn(),
  listLocalBloodPressureObservations: jest.fn(),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

export function setOverviewRefocusReader(reader: typeof mockReader) {
  mockReader = reader;
}
