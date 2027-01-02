import '../testSupport/remoteConversationKeychain';
import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../../storage/deviceKeychain';
import * as generation from '../../../agent/execution/consentGeneration';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { chatGPTCredentialMutation } from '../../../providers/chatGPTConsentIdentity';
import {
  nativeChatGPTSelectionServices,
  notifyChatGPTAccountChanged,
} from '../../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import { subscribeHealthPatternPresentationLoss } from '../healthPatternPresentationLoss';

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

// Run real mutation notifications with in-memory storage. Retirement must occur
// synchronously, even before a pending credential write or logout completes.
const changes: ReadonlyArray<readonly [string, () => unknown]> = [
  ['account replacement or logout', notifyChatGPTAccountChanged],
  ['account mutation', () => chatGPTCredentialMutation.begin()()],
  ['selection', () => providerSelectionStore.clear()],
  ['voice credential', () => apiCredentialMutation.begin()()],
  ['consent', () => settingsConsentAuthority('conversation').revoke()],
  ['data clear', notifyLocalDataCleared],
  ...apiKeyProviders.map(
    descriptor =>
      [
        descriptor.id,
        () => apiKeyCredentialStore(descriptor).removeKey(),
      ] as const,
  ),
];

test.each(changes)(
  'retires immediately on %s and unsubscribes',
  async (_, change) => {
    jest
      .spyOn(generation, 'createConsentGeneration')
      .mockReturnValue('a'.repeat(64));
    const retire = jest.fn();
    const stop = subscribeHealthPatternPresentationLoss(retire);
    try {
      const pending = change();
      expect(retire).toHaveBeenCalledTimes(1);
      await pending;
    } finally {
      stop();
    }
    await change();
    expect(retire).toHaveBeenCalledTimes(1);
  },
);

test('observation never reads or mutates a credential or lists accounts', () => {
  const accounts = jest.spyOn(nativeChatGPTSelectionServices, 'listAccounts');
  const models = jest.spyOn(nativeChatGPTSelectionServices, 'listModels');
  const retire = jest.fn();
  const stop = subscribeHealthPatternPresentationLoss(retire);
  notifyChatGPTAccountChanged();
  stop();
  expect(retire).toHaveBeenCalledTimes(1);
  for (const operation of [
    accounts,
    models,
    getGenericPassword,
    setGenericPassword,
    resetGenericPassword,
  ])
    expect(operation).not.toHaveBeenCalled();
});

test('failed ownership admission releases listeners it already installed', () => {
  const retire = jest.fn();
  jest
    .spyOn(apiKeyCredentialStore(apiKeyProviders[0]), 'subscribe')
    .mockImplementationOnce(() => {
      throw new Error('missing owner');
    });
  expect(() => subscribeHealthPatternPresentationLoss(retire)).toThrow(
    'missing owner',
  );
  notifyChatGPTAccountChanged();
  notifyLocalDataCleared();
  expect(retire).not.toHaveBeenCalled();
});
