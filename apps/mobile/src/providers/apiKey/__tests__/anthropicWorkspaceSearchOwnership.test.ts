import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyOption } from '../apiKeySelectionOptions';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { scopedApiKeyDescriptor } from '../anthropicWorkspaceScope';
import {
  descriptor,
  query,
  citation,
  searchReply,
  connected,
} from '../testSupport/anthropicWorkspaceDispatchFixture';

beforeEach(() => mockKeychain.items.clear());

test.each([true, false])(
  'retired public search never publishes a valid old response (scoped=%s)',
  async scoped => {
    const { store, credential, model } = await connected(scoped);
    const transport = jest.fn(async () => {
      await store.saveKey('synthetic-replacement');
      return searchReply;
    });
    const { provider } = apiKeyOption(
      descriptor,
      model,
      store,
      credential,
      transport,
    );
    const result = await provider.searchPublicWeb!({ query });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain(citation.url);
  },
);

test.each([true, false])(
  'retired public search never dispatches a just-returned old key (scoped=%s)',
  async scoped => {
    const { store, credential, model } = await connected(scoped);
    const transport = jest.fn(async () => searchReply);
    const provider = createApiKeyLanguageModelProvider({
      descriptor: scopedApiKeyDescriptor(
        descriptor,
        credential.anthropicWorkspace?.workspaceId,
      ),
      modelId: model.id,
      modelDisplayName: model.displayName,
      catalogModel: model,
      requestKey: async () => {
        const oldKey = await store.requestKey(credential.epoch);
        await store.saveKey('synthetic-replacement');
        return oldKey;
      },
      credentialCurrent: credential.isCurrent,
      transport,
    });
    expect(await provider.searchPublicWeb!({ query })).toMatchObject({
      ok: false,
    });
    expect(transport).not.toHaveBeenCalled();
  },
);
