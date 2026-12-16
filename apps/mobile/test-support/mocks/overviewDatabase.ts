// An isolated display read and the live owner are independent ports.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'readIsolatedOverview',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
export {};
