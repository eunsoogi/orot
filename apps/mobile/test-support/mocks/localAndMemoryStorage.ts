// Supply the two openers without opting into owner checks.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalAgentMemoryDatabase',
    'openLocalStorage',
  ),
);
export {};
