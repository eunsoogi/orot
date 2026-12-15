// Expose the read contract without inventing device write access.
jest.mock('react-native-keychain', () =>
  require('../keychainMock').keychainMock(),
);
export {};
