// Synthetic local device-only credential operations.
jest.mock('../../src/storage/deviceKeychain', () =>
  require('../keychainMock').writableKeychainMock('device-only'),
);
export {};
