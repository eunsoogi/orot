// The tests open the file themselves: only the encrypted connection is absent.
jest.mock('../../src/storage/officialDatabaseClient', () =>
  require('../opSqliteMock').opSqliteMock('synthetic'),
);
jest.mock('../../src/storage/secureDatabase', () => ({
  ...require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalAgentMemoryDatabase',
    'openLocalAppointmentRepository',
  ),
  readIsolatedOverview: {},
}));
export {};
