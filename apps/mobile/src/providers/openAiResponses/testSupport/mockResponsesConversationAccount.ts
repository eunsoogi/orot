import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { streamKey } from '../../apiKey/testSupport/syntheticApiKeyStream';

jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountRevisionMatches: jest.fn(),
    responsesCredentials: jest.fn(),
  },
}));
jest.mock('../../../voiceSettings/voiceConsentIdentity', () => ({
  apiCredentialMutation: { capture: jest.fn(), subscribe: jest.fn() },
}));

/** A current synthetic credential for both direct and guarded handoff tests. */
export function mockResponsesConversationAccount() {
  jest.mocked(voiceSettingsStore.accountRevisionMatches).mockReturnValue(true);
  jest
    .mocked(voiceSettingsStore.responsesCredentials)
    .mockResolvedValue(streamKey);
  jest.mocked(apiCredentialMutation.capture).mockReturnValue(() => true);
  jest.mocked(apiCredentialMutation.subscribe).mockReturnValue(jest.fn());
}
