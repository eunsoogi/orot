// Load both witnesses before a graph imports its provider or consent reader.
export const mockLoadChoice = jest.fn();
jest.mock('../../../providers/selection/keychainSelectionStore', () => ({
  ...jest.requireActual('../../../providers/selection/keychainSelectionStore'),
  providerSelectionStore: {
    load: () => mockLoadChoice(),
    liveWitness: () => () => true,
  },
}));
jest.mock('../../../providers/chatGPTConsentIdentity', () => ({
  ...jest.requireActual('../../../providers/chatGPTConsentIdentity'),
  readChatGPTConsentCredential: async () => ({
    epoch: 'synthetic',
    isCurrent: () => true,
  }),
}));
