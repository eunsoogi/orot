/** Keep the production credential and selection code on a per-test-file
 * Keychain substitute. Import before any module reads native credentials. */
jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
export {};
