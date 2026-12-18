jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../providers/chatGPTConsentIdentity', () => ({
  chatGPTCredentialMutation: { subscribe: jest.fn(), capture: jest.fn() },
  readChatGPTConsentCredential: jest.fn(),
}));

jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(),
}));
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    load: jest.fn(),
    loadCommittedVoicePair: jest.fn(),
    save: jest.fn(),
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    discoverModels: jest.fn(),
    consentAccountEpoch: jest.fn(),
    subscribe: jest.fn(),
    loadDisplayModelCatalog: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
    refreshMenuResponsesCatalog: jest.fn(),
  },
}));
jest.mock('../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));
export {};
