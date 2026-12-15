// Only the opener is available. There is no current-owner witness.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalAgentMemoryDatabase',
  ),
);
export {};
