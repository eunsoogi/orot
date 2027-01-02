// Expose the read contract without inventing device write access.
jest.mock('../../src/storage/deviceKeychain', () =>
  require('../keychainMock').keychainMock(),
);
export {};
