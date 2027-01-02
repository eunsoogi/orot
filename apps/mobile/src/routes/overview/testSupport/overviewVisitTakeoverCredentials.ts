import * as keychain from 'react-native-keychain';
import { saveModelSettingsConsent } from '../../../agent/execution/saveModelSettingsConsent';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { initializeChatGPTConsentCredential } from '../../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../../providers/selection/types';
import * as selectedAiMod from '../../../providers/selection/resolveSelectedAiProvider';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import type { VisitModelKind } from './syntheticVisitReplies';

/** In-memory OS Keychain boundary so consent and credential code runs unmodified. */
export function installMemoryKeychain() {
  const entries = new Map<string, { username: string; password: string }>();
  jest
    .spyOn(keychain, 'getGenericPassword')
    .mockImplementation(async options => {
      const service =
        (options as { service?: string } | undefined)?.service ?? '';
      const entry = entries.get(service);
      return entry ? ({ service, ...entry } as never) : false;
    });
  jest
    .spyOn(keychain, 'setGenericPassword')
    .mockImplementation(async (username, password, options) => {
      const service =
        (options as { service?: string } | undefined)?.service ?? '';
      entries.set(service, { username, password });
      return { service, storage: 'synthetic' } as never;
    });
  jest
    .spyOn(keychain, 'resetGenericPassword')
    .mockImplementation(async options => {
      const service =
        (options as { service?: string } | undefined)?.service ?? '';
      entries.delete(service);
      return true;
    });
  return {
    clear: () => entries.clear(),
  };
}

/** Seeds the outer credential identity for the chosen model route and optionally
 * records consent through the real model-settings save path. */
export async function prepareVisitConsentCredential(input: {
  readonly model: VisitModelKind;
  readonly selection: ProviderSelection;
  readonly selectedAi?: selectedAiMod.SelectedAiResolution;
  readonly grantRealConsent?: boolean;
}) {
  const { model, selection, selectedAi, grantRealConsent } = input;
  if (selectedAi) {
    jest
      .spyOn(selectedAiMod, 'resolveSelectedAiProvider')
      .mockResolvedValue(selectedAi);
  }
  await providerSelectionStore.save(selection);
  const descriptor = apiKeyProviderDescriptor(model);
  if (descriptor) {
    await apiKeyCredentialStore(descriptor).saveKey('synthetic-key-initial');
  } else if (model === 'account') {
    await initializeChatGPTConsentCredential(async () => true);
  } else if (model === 'openai-api-responses') {
    await voiceSettingsStore.save({
      mode: 'openai-api',
      model: 'gpt-realtime-2.1-mini',
      replacementKey: 'synthetic-openai-key-initial',
    });
    await voiceSettingsStore.consentAccountEpoch(true);
  }
  if (grantRealConsent && model !== 'on-device') {
    await saveModelSettingsConsent({
      slot: 'conversation',
      selection,
      recipient: settingsConsentRecipient(selection.providerId)!,
      remote: true,
      store: providerSelectionStore,
      signal: new AbortController().signal,
      isCurrent: () => true,
    });
  }
}

export async function rotateVisitApiKey(
  model: VisitModelKind,
  nextKey: string | null,
) {
  if (model === 'openai-api-responses') {
    await voiceSettingsStore.save(
      nextKey === null
        ? { mode: 'local', model: 'apple-system-speech', removeKey: true }
        : {
            mode: 'openai-api',
            model: 'gpt-realtime-2.1-mini',
            replacementKey: nextKey,
          },
    );
    return;
  }
  const descriptor = apiKeyProviderDescriptor(model);
  if (!descriptor) return;
  const store = apiKeyCredentialStore(descriptor);
  if (nextKey === null) await store.removeKey();
  else await store.saveKey(nextKey);
}
