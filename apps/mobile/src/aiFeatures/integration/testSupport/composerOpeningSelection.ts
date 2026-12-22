import * as openAI from '../../../providers/openai';
import * as apiKeyAdapter from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import * as responses from '../../../providers/openAiResponses/openAiResponsesConversationOptions';
import { attestConversationResponsesOption } from '../../../providers/openAiResponses/openAiResponsesCatalogPolicy';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import * as platformOptions from '../../../providers/selection/options';
import * as pccOption from '../../../providers/selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import type { combinedPreludeApiFixture } from './combinedPreludeApiFixture';
import type { composerOpeningRoute } from './composerOpeningRoute';
import { chooseApiModel, connectTextVendor } from './remoteConversationHttp';
import {
  syntheticPlanCatalog,
  syntheticPlanCredential,
} from './syntheticPlanCatalog';

type Route = Parameters<typeof composerOpeningRoute>[0];
type Turn = ReturnType<typeof composerOpeningRoute>;
type ApiFixture = ReturnType<typeof combinedPreludeApiFixture>;
const account = {
  issuedClientID: 'synthetic',
  hasDirectPlanAccess: true,
  requiresSignIn: false,
};

/** The Responses adapter refuses a request once its own key is gone. */
const keyedOption = (
  option: ProviderSelectionOption,
  keyCurrent: () => boolean,
): ProviderSelectionOption => ({
  ...option,
  provider: {
    ...option.provider,
    generate: async (...sent) =>
      keyCurrent()
        ? option.provider.generate(...sent)
        : {
            ok: false,
            error: {
              code: 'credential_unavailable',
              message: 'Synthetic key change.',
              retryable: false,
            },
          },
  },
});

/** Save the choice as Settings does and leave the app's own resolver, selection
 * witness and key owner in place. Only the platform loaders, the account reads
 * and the transports of each turn are synthetic. */
export async function installComposerOpeningSelection(
  route: Route,
  turn: () => Turn,
) {
  const { provider, option, modelId } = turn();
  const listModels = jest
    .spyOn(nativeChatGPTSelectionServices, 'listModels')
    .mockResolvedValue({ ok: true, value: [] });
  const keep = {
    selection: { providerId: provider.id, modelId },
    listModels,
    replaceKey: async () => {},
    removeKey: async () => {},
    /** Refreshes the catalog of a new key, as Settings does. */
    reconnect: async () => {},
  };
  if (route === 'claude' || route === 'gemini') {
    const vendor = apiKeyProviderDescriptor(provider.id)!;
    const create = apiKeyAdapter.createApiKeyLanguageModelProvider;
    const api = () => turn().transport as ApiFixture;
    jest
      .spyOn(apiKeyAdapter, 'createApiKeyLanguageModelProvider')
      .mockImplementation(options =>
        create({
          ...options,
          transport: (...sent) => api().http(...sent),
          streamTransport: (...sent) => api().stream(...sent),
        }),
      );
    const store = await connectTextVendor(vendor, undefined);
    const { providerId, modelId: savedModel } = (await store.load())!;
    const key = apiKeyCredentialStore(vendor);
    // A key change alone leaves the saved model choice as it is.
    const replaceKey = async () => {
      await key.saveKey('synthetic-key-new');
    };
    return {
      ...keep,
      selection: { providerId, modelId: savedModel },
      replaceKey,
      removeKey: async () => {
        await key.removeKey();
      },
      reconnect: async () => {
        await replaceKey();
        await chooseApiModel(vendor, undefined);
      },
    };
  }
  await providerSelectionStore.save(keep.selection);
  if (route === 'openai') {
    let key: object | undefined = {};
    jest
      .spyOn(responses, 'loadSavedConversationResponsesOption')
      .mockImplementation(async () => {
        const mine = key;
        return (
          mine &&
          attestConversationResponsesOption(
            keyedOption(turn().option, () => key === mine),
            () => key === mine,
          )
        );
      });
    return {
      ...keep,
      replaceKey: async () => {
        key = {};
      },
      removeKey: async () => {
        key = undefined;
      },
      reconnect: async () => {
        key = {};
      },
    };
  }
  if (route === 'chatgpt') {
    // Ordinary conversations use a saved catalog receipt, not a live refresh.
    syntheticPlanCredential();
    syntheticPlanCatalog(account.issuedClientID, () => [
      { slug: modelId, displayName: 'Synthetic' },
    ]);
    jest.spyOn(openAI, 'createOpenAIPlanProvider').mockReturnValue(provider);
    for (const read of ['listAccounts', 'loadAccountSummary'] as const)
      jest
        .spyOn(nativeChatGPTSelectionServices, read)
        .mockResolvedValue(
          (read === 'listAccounts' ? [account] : account) as never,
        );
  }
  jest
    .spyOn(platformOptions, 'loadAppleSelectionOption')
    .mockResolvedValue(option);
  jest
    .spyOn(pccOption, 'loadPrivateCloudComputeOption')
    .mockResolvedValue(option);
  return keep;
}
