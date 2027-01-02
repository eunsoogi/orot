import * as Keychain from '../../storage/deviceKeychain';
import {
  chatGPTCredentialMutation,
  mutateChatGPTConsentCredential,
} from '../chatGPTConsentIdentity';
import { noSavedAccount } from '../noSavedAccount';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';

jest.mock(
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);

const plan = 'chatgpt-plan:synthetic:responses';

test.each([plan, OPENAI_RESPONSES_PROVIDER_ID, 'anthropic-api'])(
  '%s: no saved account is an answer, a locked Keychain is not',
  async providerId => {
    expect(await noSavedAccount(providerId)).toBe(true);
    jest
      .spyOn(Keychain, 'getGenericPassword')
      .mockRejectedValueOnce(new Error('Synthetic locked Keychain'));
    await expect(noSavedAccount(providerId)).rejects.toThrow();
  },
);

test('a sign-in that is still running is not an answer, and a signed-out account is', async () => {
  await mutateChatGPTConsentCredential(async () => undefined, false);
  expect(await noSavedAccount(plan)).toBe(false);
  await mutateChatGPTConsentCredential(async () => undefined, true);
  expect(await noSavedAccount(plan)).toBe(true);
  const finish = chatGPTCredentialMutation.begin();
  expect(await noSavedAccount(plan)).toBe(false);
  finish();
});
