jest.mock('../../src/voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    classificationCredentials: jest.fn(async () => 'synthetic-key'),
    accountStatus: jest.fn(async () => ({ connected: true, revision: 7 })),
    accountRevisionMatches: jest.fn(() => true),
    subscribe: jest.fn(() => jest.fn()),
  },
}));
export {};
