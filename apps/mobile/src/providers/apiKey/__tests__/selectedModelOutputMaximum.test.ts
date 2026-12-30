import '../../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import {
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../apiKeySelectionOptions';
import { bridgeFromReplies } from '../testSupport/streamFromReplies';
import { textReply } from '../testSupport/syntheticApiKeyStream';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';
import { selectionStore } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';

test.each(
  (['generate', 'stream'] as const).flatMap(path =>
    [undefined, 512].map(explicit => [path, explicit] as const),
  ),
)(
  '%s resolves the selected mandatory model fact only for dispatch without explicit maximum (%s)',
  async (path, explicit) => {
    const vendor = apiKeyProviderDescriptor('anthropic-api')!;
    const modelId = 'claude-synthetic-lazy-output';
    const choice = { providerId: vendor.id, modelId };
    const store = selectionStore(choice);
    await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
    const metadata = {
      status: 200,
      json: syntheticAnthropicModel(modelId, { max_tokens: 23456 }),
    };
    const reply = {
      status: 200,
      json: textReply('anthropic-api', 'Synthetic answer.'),
    };
    const http = syntheticApiHttp(
      {
        status: 200,
        json: { data: [syntheticAnthropicModel(modelId)], has_more: false },
      },
      ...(explicit === undefined ? [metadata, reply] : [reply]),
    );
    bridgeFromReplies(http.transport);
    await loadApiKeyCatalogOptions(vendor, {
      explicitRefreshProvider: vendor.id,
      transport: http.transport,
    });
    const option = await loadSavedApiKeyOption(vendor, choice, store, {
      transport: http.transport,
    });
    if (!option) throw new Error('Expected verified selected membership');
    expect(http.requests.map(r => r.method)).toEqual(['GET']);
    const request = {
      messages: [
        { role: 'user' as const, content: 'Synthetic authorized request.' },
      ],
      ...(explicit === undefined ? {} : { maxOutputTokens: explicit }),
    };
    if (path === 'generate') {
      await expect(option.provider.generate(request)).resolves.toMatchObject({
        ok: true,
        value: { text: 'Synthetic answer.', finishReason: 'complete' },
      });
    } else {
      const events = [];
      for await (const event of option.provider.stream!(request))
        events.push(event);
      expect(events.at(-1)).toMatchObject({
        ok: true,
        value: {
          type: 'completed',
          response: { text: 'Synthetic answer.', finishReason: 'complete' },
        },
      });
    }
    expect(http.requests.map(r => r.method)).toEqual(
      explicit === undefined ? ['GET', 'GET', 'POST'] : ['GET', 'POST'],
    );
    if (explicit === undefined)
      expect(
        http.requests[1] && [
          http.requests[1].method,
          http.requests[1].url,
          http.requests[1].body,
        ],
      ).toEqual([
        'GET',
        'https://api.anthropic.com/v1/models/' + modelId,
        undefined,
      ]);
    expect(JSON.parse(http.requests.at(-1)!.body!)).toMatchObject({
      model: modelId,
      max_tokens: explicit ?? 23456,
    });
  },
);
