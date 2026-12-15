// Use a repository without a memory database connection.
jest.mock('../../src/storage/secureDatabase', () =>
  require('../secureDatabaseMock').secureDatabaseMock('openLocalStorage'),
);
export {};
