import '../../../../test-support/mocks/unlockedDevice';
import '../testSupport/remoteConversationKeychain';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../../providers/apiKey/apiKeySelectionOptions';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { textReply } from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { bridgeFromReplies } from '../../../providers/apiKey/testSupport/streamFromReplies';
import { createAiFeatureServices } from '../featureServices';
import {
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

test('ordinary send recovers only required selected metadata and never dispatches after denied consent', async () => {
  const vendor = apiKeyProviderDescriptor('anthropic-api')!;
  const modelId = 'claude-synthetic-ordinary-metadata';
  const choice = { providerId: vendor.id, modelId };
  const store = selectionStore(choice);
  await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
  const result = JSON.stringify({
    type: 'result',
    value: {
      answerKind: 'conversation',
      answer: '합성 답변이에요.',
      a2uiFrames: [],
    },
    citations: [],
  });
  const reply = { status: 200, json: textReply('anthropic-api', result) };
  const http = syntheticApiHttp(
    {
      status: 200,
      json: {
        data: [syntheticAnthropicModel(modelId, { max_input_tokens: 64000 })],
        has_more: false,
      },
    },
    {
      status: 200,
      json: syntheticAnthropicModel(modelId, {
        max_tokens: 23456,
        max_input_tokens: 64000,
      }),
    },
    reply,
    reply,
    reply,
    reply,
  );
  bridgeFromReplies(http.transport);
  await loadApiKeyCatalogOptions(vendor, {
    explicitRefreshProvider: vendor.id,
    transport: http.transport,
  });
  let allowed = false;
  const authorize = jest.fn(async () =>
    allowed ? ('authorized' as const) : ('renewal_required' as const),
  );
  const app = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: store,
        loadReportApiKeyOption: (descriptor, selected, options) =>
          loadReportApiKeyOption(descriptor, selected, {
            ...options,
            transport: http.transport,
          }),
      },
      loadLocalData: async () => localData([]).data,
    },
  );
  await expect(app.sendRagMessage('합성 인사예요.', [])).resolves.toMatchObject(
    {
      status: 'failure',
      kind: 'consent_required',
    },
  );
  expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
    ['GET', 'https://api.anthropic.com/v1/models?limit=100', undefined],
    ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
  ]);
  expect(authorize).toHaveBeenCalled();
  allowed = true;
  await expect(app.sendRagMessage('합성 인사예요.', [])).resolves.toMatchObject(
    {
      status: 'answer',
      answer:
        '합성 답변이에요.\n\n공개 웹검색을 사용할 수 없어 검색 결과를 반영하지 못했어요.',
    },
  );
  const sent = http.requests.filter(r => r.method === 'POST');
  expect(sent.length).toBeGreaterThan(0);
  for (const request of sent)
    expect(JSON.parse(request.body!)).toMatchObject({
      model: modelId,
      max_tokens: 23456,
    });
  expect(http.requests.filter(r => r.method === 'GET')).toHaveLength(2);
  expect(store.save).not.toHaveBeenCalled();
});

test('Stop during a real ordinary metadata dispatch fences the late response', async () => {
  const vendor = apiKeyProviderDescriptor('anthropic-api')!;
  const modelId = 'claude-synthetic-ordinary-stop';
  const store = selectionStore({ providerId: vendor.id, modelId });
  await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
  const controller = new AbortController();
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const http = syntheticApiHttp({
    status: 200,
    json: syntheticAnthropicModel(modelId, {
      max_tokens: 23456,
      max_input_tokens: 64000,
    }),
  });
  const authorize = jest.fn(async () => 'authorized' as const);
  const app = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: store,
        loadReportApiKeyOption: (descriptor, selected, options) =>
          loadReportApiKeyOption(descriptor, selected, {
            ...options,
            transport: async (request, signal) => {
              if (!signal) throw new Error('Expected real dispatch signal');
              const response = await http.transport(request, signal);
              entered.resolve(signal);
              await release.promise;
              return response;
            },
          }),
      },
      loadLocalData: async () => localData([]).data,
    },
  );
  const pending = app.sendRagMessage('합성 인사예요.', [], controller.signal);
  const signal = await entered.promise;
  controller.abort();
  expect(signal.aborted).toBe(true);
  release.resolve();
  await expect(pending).resolves.toMatchObject({
    status: 'failure',
    kind: 'cancelled',
  });
  expect(authorize).not.toHaveBeenCalled();
  expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
    ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
  ]);
});
