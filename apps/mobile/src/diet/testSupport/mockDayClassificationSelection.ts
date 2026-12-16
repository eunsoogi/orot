// Native Keychain represents a missing feature slot as false, not undefined.
jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/conversationModelPhotoInput', () => ({
  ...jest.requireActual(
    '../../aiFeatures/integration/conversationModelPhotoInput',
  ),
  conversationModelPhotoInput: jest.fn(),
}));
export {};
