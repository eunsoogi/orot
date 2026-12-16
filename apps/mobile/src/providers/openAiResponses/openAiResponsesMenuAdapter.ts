import {
  bindImageInputPort,
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { optionalNativeModule } from '../../native/requireNativeModule';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import {
  captureMealMenuConsentValidity,
  localMealMenuRecognitionConsent,
} from '../../diet/mealMenuRecognitionConsent';
import { nativeApiHttpStreamTransport } from '../apiKey/nativeApiHttpStream';
import type { ProviderSelectionOption } from '../selection/types';
import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
  isDocumentedResponsesImageModel,
} from './openAiResponsesIdentity';
import {
  readResponsesPhoto,
  responsesPhotoRequest,
} from './openAiResponsesPhotoWire';

type Account = { readonly connected: boolean; readonly revision: number };
const options = new WeakMap<ProviderSelectionOption, () => boolean>();

export function isMenuResponsesOptionCurrent(option: ProviderSelectionOption) {
  return (
    option.provider.id !== OPENAI_RESPONSES_PROVIDER_ID ||
    options.get(option)?.() === true
  );
}

export function isMenuResponsesOption(option: ProviderSelectionOption) {
  return options.has(option);
}

type NativeStream = { start?: unknown; cancel?: unknown };
export function hasMenuResponsesTransport() {
  const bridge = optionalNativeModule<NativeStream>('HttpEventStreamModule');
  return (
    typeof bridge?.start === 'function' && typeof bridge.cancel === 'function'
  );
}

/** Only the Menu picker/loader ask for this provider. Catalog presence proves
 * eligibility, not authority to resolve the key or send a meal photo. */
export async function loadMenuResponsesOptions(
  account?: Account,
): Promise<ProviderSelectionOption[]> {
  if (!hasMenuResponsesTransport()) return [];
  const credential = apiCredentialMutation.capture();
  if (!credential) return [];
  const currentAccount = account ?? (await voiceSettingsStore.accountStatus());
  if (!currentAccount.connected || !credential()) return [];
  const { revision } = currentAccount;
  const ids = await voiceSettingsStore.loadMenuResponsesCatalog(revision);
  if (!credential() || !voiceSettingsStore.accountRevisionMatches(revision))
    return [];
  return ids
    .filter(isDocumentedResponsesImageModel)
    .map(modelId => createMenuResponsesOption(modelId, revision, credential));
}

function createMenuResponsesOption(
  modelId: string,
  revision: number,
  credential: () => boolean,
) {
  const provider: LanguageModelProvider = {
    id: OPENAI_RESPONSES_PROVIDER_ID,
    kind: 'language-model',
    displayName: 'OpenAI API - Responses',
    capabilities: {
      inputTypes: ['text', 'image'],
      structuredOutput: false,
      streaming: false,
      toolCalling: false,
    },
    // This option implements only the existing scoped image port, never chat.
    async generate() {
      return providerFailure({
        code: 'unsupported_capability',
        retryable: false,
        message: 'Use the menu image input.',
      });
    },
  };
  const target = Object.freeze({
    providerId: provider.id,
    modelId,
    recipient: OPENAI_RESPONSES_RECIPIENT,
  });
  const accountCurrent = () =>
    credential() && voiceSettingsStore.accountRevisionMatches(revision);
  bindImageInputPort(provider, {
    model: modelId,
    destination: 'remote',
    async support() {
      return accountCurrent() ? 'supported' : 'unavailable';
    },
    async send(input) {
      const consentCurrent = captureMealMenuConsentValidity();
      const controller = new AbortController();
      const stop = () => controller.abort();
      const live = () =>
        !controller.signal.aborted &&
        !input.signal.aborted &&
        accountCurrent() &&
        consentCurrent() &&
        input.isCurrent();
      const unsubscribe = apiCredentialMutation.subscribe(stop);
      input.signal.addEventListener('abort', stop, { once: true });
      try {
        if (
          !live() ||
          !(await localMealMenuRecognitionConsent().has(target)) ||
          !live()
        )
          return null;
        const key = await voiceSettingsStore.menuResponsesCredentials(
          revision,
          controller.signal,
        );
        if (!live()) return null;
        const request = responsesPhotoRequest(
          key,
          modelId,
          input.text,
          input.jpegBase64s,
        );
        if (!request || !live() || input.beforeNativeStart?.() === false)
          return null;
        return await readResponsesPhoto(
          nativeApiHttpStreamTransport,
          request,
          controller.signal,
          live,
        );
      } catch {
        return null;
      } finally {
        unsubscribe();
        input.signal.removeEventListener('abort', stop);
      }
    },
  });
  const result: ProviderSelectionOption = Object.freeze({
    provider,
    modelId,
    displayName: modelId,
    recipient: target.recipient,
    billingEntity: target.recipient,
    catalogGroup: { id: provider.id, title: provider.displayName },
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' as const },
  });
  options.set(result, accountCurrent);
  return result;
}
