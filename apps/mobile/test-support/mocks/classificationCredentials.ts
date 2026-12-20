jest.mock('../../src/voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    classificationCredentials: jest.fn(async () => 'synthetic-key'),
    accountStatus: jest.fn(async () => ({ connected: true, revision: 7 })),
    accountRevisionMatches: jest.fn(() => true),
    loadMenuResponsesCatalogProof: jest.fn(async () => ({
      ids: ['gpt-6-luna'],
      isCurrent: (id: string) => id === 'gpt-6-luna',
    })),
    subscribe: jest.fn(() => jest.fn()),
  },
}));
export {};
