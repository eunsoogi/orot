// Expose the repository and a separately guarded memory database.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
export {};
