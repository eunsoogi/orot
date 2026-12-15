// This fixture has the device-only policy and no storage type constant.
jest.mock('react-native-keychain', () =>
  require('../keychainMock').writableKeychainMock(),
);
export {};
