import './coldOverviewAppPorts';
import type { SqlDatabase } from '@orot/storage';
import type { fixture as realOverviewFixture } from '../src/storage/testSupport/overviewRefocusSqliteFixture';

/** Mount the real configured app while replacing only its OS/DB ownership ports. */
let mockExactOwner: SqlDatabase | undefined;
let mockExactRead:
  Awaited<ReturnType<typeof realOverviewFixture>>['read'] | undefined;
jest.mock('../src/storage/officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../src/storage/secureDatabase', () => {
  const actual = jest.requireActual('../src/storage/secureDatabase');
  return {
    ...actual,
    get readIsolatedOverview() {
      return mockExactRead;
    },
    async openLocalAgentMemoryDatabase() {
      return mockExactOwner;
    },
    isCurrentLocalAgentMemoryDatabase: (owner: SqlDatabase) =>
      owner === mockExactOwner,
  };
});
jest.mock('../src/routes/overview/readOverviewHeartWorkout', () => ({
  unavailableOverviewWorkout: { status: 'unavailable' },
  readOverviewHeartWorkout: jest.fn(async () => ({
    result: { status: 'unavailable' },
  })),
}));

export function setColdOverviewOwner(
  owner?: SqlDatabase,
  reader?: Awaited<ReturnType<typeof realOverviewFixture>>['read'],
) {
  mockExactOwner = owner;
  mockExactRead = reader;
}
