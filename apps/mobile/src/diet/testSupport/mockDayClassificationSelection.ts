// Native Keychain represents a missing feature slot as false, not undefined.
jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
export {};
