// The consumer reads the storage type as well as the device-only policy.
jest.mock('react-native-keychain', () =>
  require('../keychainMock').writableKeychainMock('device-only', true),
);
export {};
