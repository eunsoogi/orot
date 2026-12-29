import '../../../test-support/mocks/settingsSaveUndo';
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    load: jest.fn(),
    save: jest.fn(),
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(() => true),
    discoverModels: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
    refreshMenuResponsesCatalog: jest.fn(),
    subscribe: jest.fn(() => () => {}),
  },
}));
