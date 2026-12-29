jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    // The integrated call hydrates settings explicitly and does not observe live mutations.
    load: jest.fn(),
    subscribe: () => () => {},
    // The model settings refuse an incomplete store.
    save: jest.fn(),
    discoverModels: jest.fn(),
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
    liveCredentials: jest.fn(),
    loadCommittedVoicePair: jest.fn(),
    stageVoicePair: jest.fn(),
    activateVoicePair: jest.fn(),
    captureVoicePairPublication: jest.fn(),
    captureRecord: async () => async () => undefined,
  },
}));
jest.mock('react-native-keychain', () =>
  require('../../../test-support/keychainMock').resettableKeychainMock(
    'device',
    false,
  ),
);
export {};
