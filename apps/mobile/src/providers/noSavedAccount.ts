import { apiCredentialMutation } from '../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';
import { apiKeyCredentialStore } from './apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from './apiKey/apiKeyProviderRegistry';
import { chatGPTAccountUnlinked } from './chatGPTConsentIdentity';
import { OPENAI_RESPONSES_PROVIDER_ID } from './openAiResponses/openAiResponsesIdentity';

/** True only when a finished read proves that no account with an epoch is saved. */
export async function noSavedAccount(providerId: string) {
  if (providerId.startsWith('chatgpt-plan:')) return chatGPTAccountUnlinked();
  const descriptor = apiKeyProviderDescriptor(providerId);
  const key = descriptor && apiKeyCredentialStore(descriptor);
  if (!key && providerId !== OPENAI_RESPONSES_PROVIDER_ID) return true;
  const unchanged = (
    key ? key.credentialMutation : apiCredentialMutation
  ).capture();
  const saved = key
    ? (await key.status()).connected
    : await voiceSettingsStore.consentAccountEpoch();
  return unchanged?.() === true && !saved;
}
