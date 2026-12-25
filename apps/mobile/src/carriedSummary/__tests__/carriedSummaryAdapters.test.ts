import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { createChatGPTPlanProvider } from '@orot/provider-openai';
import { FakeBridge } from '../../../../../packages/provider-openai/__tests__/providerTestSupport';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import {
  connectTextVendor,
  reply,
} from '../../aiFeatures/integration/testSupport/remoteConversationHttp';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { loadSavedApiKeyOption } from '../../providers/apiKey/apiKeySelectionOptions';
import { syntheticApiHttp } from '../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  carriedSummaryRequest,
  readCarriedSummaryAnswer,
} from '../summaryRequest';
import { carriedSummarySizes } from '../summarySize';

const text = '{"claims":["새 요약 문장입니다."]}';
const material = {
  previousSummary: ['앞선 요약 문장입니다.'],
  reports: [{ kind: 'daily_summary', day: '2035-01-01', claims: ['결과'] }],
  turns: [{ at: '2035-01-01T00:00:00.000Z', question: '질문', answer: '대답' }],
};

/** Every adapter must accept the same request. Bridges and HTTP are synthetic. */
async function answered(provider: LanguageModelProvider, window: number) {
  const sizes = carriedSummarySizes({ contextWindowTokens: window });
  const request = carriedSummaryRequest(material, sizes, provider);
  const result = await provider.generate(request, {});
  if (!result.ok) throw new Error(result.error.code);
  return readCarriedSummaryAnswer(result.value, sizes.summaryTokens);
}
const expected = ['새 요약 문장입니다.'];

test.each(['on-device', 'private-cloud-compute'] as const)(
  'the Apple adapter accepts the request on %s',
  async route => {
    const bridge = new FakeNativeBridge();
    bridge.generated = { text, toolCalls: [], finishReason: 'complete' };
    expect(
      await answered(new AppleFoundationModelsProvider(bridge, route), 4096),
    ).toEqual(expected);
    expect(bridge.generateCount).toBe(1);
  },
);

test.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  'the %s adapter accepts the request',
  async (_id, vendor) => {
    const store = await connectTextVendor(vendor, 1_000_000);
    const http = syntheticApiHttp(reply(vendor, text));
    const option = await loadSavedApiKeyOption(
      vendor,
      (await store.load())!,
      store,
      { transport: http.transport },
    );
    expect(await answered(option!.provider, 1_000_000)).toEqual(expected);
    expect(http.requests).toHaveLength(1);
  },
);

test('the ChatGPT plan adapter accepts the request', async () => {
  const bridge = new FakeBridge(async (requestId, target) => {
    target.emit({ requestId, type: 'text_delta', text });
    target.emit({ requestId, type: 'completed', text });
  });
  const provider = createChatGPTPlanProvider({
    bridge,
    native: bridge,
    issuedClientID: 'synthetic',
    model: 'gpt-test',
    modelId: 'gpt-test',
  } as never);
  expect(await answered(provider, 200_000)).toEqual(expected);
  expect(bridge.started).toHaveLength(1);
});
