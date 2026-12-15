// Require tests to supply both the connection and its current owner.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
export {};
