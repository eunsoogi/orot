import '../../../test-support/mocks/safeArea';
import './mockLiveCallSettings';

/** The Settings grant and local data a synthetic call opens. */
export const mockServices = {
  settings: jest.fn(),
  openData: jest.fn(),
};
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { subscribe: () => () => {} },
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: (...args: unknown[]) =>
    mockServices.settings(...args),
}));
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: async () => 'authorized',
    reviewRead: jest.fn(),
    isAuthorizationCurrent: current,
  }),
}));
jest.mock('../../aiFeatures/integration/localData', () => ({
  openAiFeatureLocalData: () => mockServices.openData(),
}));
