// Both record and memory owners can change during a route transition.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalRecordRepository',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
export {};
