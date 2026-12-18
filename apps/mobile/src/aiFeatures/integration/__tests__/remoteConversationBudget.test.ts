import '../testSupport/remoteConversationKeychain';
import { estimatedMessagesTokens } from '@orot/agent-runtime';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { loadApiKeyCatalogOptions } from '../../../providers/apiKey/apiKeySelectionOptions';
import { syntheticApiHttp } from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
import { refreshSavedTextModel } from '../../../providers/selection/savedTextModel';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import {
  catalogEntry,
  connectTextVendor,
  remoteConversationFixtureModel,
} from '../testSupport/remoteConversationHttp';
import {
  remoteConversationHistoryBudget as budget,
  fitsRemoteConversationHistory as fits,
} from '../remoteConversationBudget';

describe.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  '%s saved input window',
  (id, vendor) => {
    it.each([
      [200000, 100000],
      [32768, 16384],
      [1048576, 100000],
      [32769, 16384],
      [null, 50000],
      [0, 50000],
      ['32768', 50000],
      [undefined, 50000],
      [-10, 50000],
      [1.5, 50000],
      [Number.MAX_SAFE_INTEGER + 1, 50000],
      [true, 50000],
    ] as const)(
      'keeps a selectable model with declaration %p and uses %i',
      async (limit, expected) => {
        const store = await connectTextVendor(vendor, limit);
        const list = jest.fn();
        const saved = (await store.load())!;
        expect(saved).toEqual({
          providerId: id,
          modelId: remoteConversationFixtureModel(vendor),
        });
        const selected = requireSelectedAi(
          await resolveSelectedAiProvider(
            {
              selectionStore: new KeychainProviderSelectionStore(),
              loadApiKeyOptions: list,
            },
            undefined,
            'conversation-text',
          ),
        );
        expect(selected.option.contextWindowTokens).toBe(
          expected === 50000 ? undefined : limit,
        );
        expect(budget(selected.option)).toBe(expected);
        expect(list).not.toHaveBeenCalled();
      },
    );

    it('updates the declaration only after an explicit catalog refresh', async () => {
      const store = await connectTextVendor(vendor, undefined);
      const { transport, requests } = syntheticApiHttp({
        status: 200,
        json: catalogEntry(
          vendor,
          remoteConversationFixtureModel(vendor),
          32768,
        ),
      });
      const options = {
        selectionStore: store,
        loadApiKeyOptions: () =>
          loadApiKeyCatalogOptions(vendor, { transport }),
      };
      const cached = requireSelectedAi(
        await resolveSelectedAiProvider(options),
      );
      expect(budget(cached.option)).toBe(50000);
      expect(requests).toHaveLength(0);
      await loadApiKeyCatalogOptions(vendor, {
        transport,
        explicitRefreshProvider: vendor.id,
      });
      const selection = requireSelectedAi(
        await resolveSelectedAiProvider(
          options,
          undefined,
          'conversation-text',
        ),
      );
      expect(budget(selection.option)).toBe(16384);
      expect(requests.map(request => request.method)).toEqual(['GET']);
    });

    it('updates only the matching saved pair and rejects retired credentials and models', async () => {
      const store = await connectTextVendor(vendor, 32768);
      const load = () =>
        resolveSelectedAiProvider(
          { selectionStore: store },
          undefined,
          'conversation-text',
        );
      const selectedBudget = async () =>
        budget(requireSelectedAi(await load()).option);
      const selectedModel = remoteConversationFixtureModel(vendor);
      const refresh = async (model: string, declared: unknown) => {
        const { transport } = syntheticApiHttp({
          status: 200,
          json: catalogEntry(vendor, model, declared),
        });
        const { options } = await loadApiKeyCatalogOptions(vendor, {
          transport,
          explicitRefreshProvider: vendor.id,
        });
        await refreshSavedTextModel(store, options, () => true);
        return options;
      };
      expect(await selectedBudget()).toBe(16384);
      await refresh(remoteConversationFixtureModel(vendor, true), 128);
      expect((await load()).status).toBe('unavailable');
      expect(await store.load()).toEqual({
        providerId: id,
        modelId: selectedModel,
      });
      await refresh(selectedModel, 'unknown');
      expect(await selectedBudget()).toBe(50000);
      const stale = await refresh(selectedModel, 200000);
      expect(await selectedBudget()).toBe(100000);
      await apiKeyCredentialStore(vendor).saveKey('another-synthetic-key');
      await refreshSavedTextModel(store, stale, () => true);
      expect((await load()).status).toBe('unavailable');
      expect(await store.load()).toEqual({
        providerId: id,
        modelId: selectedModel,
      });
      await refresh(selectedModel, undefined);
      expect(await selectedBudget()).toBe(50000);
      jest
        .spyOn(store, 'loadTextModel')
        .mockRejectedValueOnce(new Error('Unavailable metadata'));
      expect(await selectedBudget()).toBe(50000);
    });
  },
);

test('Plan always uses its own fallback, and only history counts toward the exact boundary', () => {
  // The Plan adapter marks its options; the budget never reads a provider id.
  const [plan] = createChatGPTSelectionOptions('abc', [
    { slug: 'synthetic-900k', displayName: 'ChatGPT' },
  ]);
  expect(plan!.defaultConversationHistoryBudget).toBe(true);
  expect(budget(plan!)).toBe(50000);
  expect(budget({ ...plan!, contextWindowTokens: 1048576 })).toBe(50000);
  expect(budget({ contextWindowTokens: 1048576 })).toBe(100000);
  const summary = '앞선 대화';
  const question = '요청';
  const answer = 'Reply';
  const turns = [
    {
      id: 'x'.repeat(8192),
      createdAt: 'unbilled',
      digest: 'ignored',
      question,
      answer,
    },
  ];
  const cost = estimatedMessagesTokens([
    { role: 'user', content: summary },
    { role: 'user', content: question },
    { role: 'assistant', content: answer },
  ]);
  expect(fits({ summary, turns }, cost)).toBe(true);
  expect(fits({ summary, turns }, cost - 1)).toBe(false);
  expect(fits({ turns }, cost - 1)).toBe(true);
});
