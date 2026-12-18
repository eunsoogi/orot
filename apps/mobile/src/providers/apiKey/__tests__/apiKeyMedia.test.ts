import { createPublicWebEvidence } from '../../../aiFeatures/integration/publicWebEvidence';
import { publicEvidenceFixture } from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { parsePublicWebQuery } from '../../../agent/execution/publicWebQuery';
import { canDiscloseDirectPhoto } from '../../../agent/execution/directPhotoConsentScope';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationPhotoImageSend } from '../../../aiFeatures/integration/sendConversationPhotoImage';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import type { ApiKeyProviderId, ApiHttpResponse } from '../apiKeyProviderTypes';
import * as httpFixtures from '../testSupport/syntheticApiHttp';

function fixture(
  id: ApiKeyProviderId,
  reply: ApiHttpResponse,
  supported = true,
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const catalog = descriptor.wire.parseModels(
    id === 'anthropic-api'
      ? {
          data: [
            httpFixtures.syntheticAnthropicModel('synthetic', {
              capabilities: {
                image_input: { supported },
                server_tools: { web_search: { supported } },
              },
            }),
          ],
        }
      : {
          models: [
            {
              name: supported ? 'models/gemini-4-hydrogen' : 'models/unknown',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        },
  );
  const model = catalog!.models[0]!;
  const http = httpFixtures.syntheticApiHttp(reply);
  const requestKey = jest.fn(async () => 'synthetic-key');
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    catalogModel: model,
    modelId: model.id,
    modelDisplayName: model.displayName,
    requestKey,
    transport: http.transport,
  });
  const { input } = setupPhotoSend();
  const selected = {
    ...input.selected,
    provider,
    modelId: model.id,
    selection: { providerId: id, modelId: model.id },
    recipient: descriptor.recipient,
    option: {
      ...input.selected.option,
      recipient: descriptor.recipient,
      provider,
      modelId: model.id,
    },
  };
  return {
    provider,
    requestKey,
    http,
    input: { ...input, selected, prompt: 'caption' },
  };
}

describe.each(['anthropic-api', 'gemini-api'] as const)(
  'approved photos for %s',
  id => {
    const reply = {
      status: 200,
      json:
        id === 'anthropic-api'
          ? {
              type: 'message',
              stop_reason: 'end_turn',
              content: [{ type: 'text', text: 'answer' }],
            }
          : {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: 'answer' }] },
                },
              ],
            },
    };
    it('binds the disclosed recipient to the catalog model and sends only the chosen photos and caption', async () => {
      const { input, http, requestKey } = fixture(id, reply);
      expect(canDiscloseDirectPhoto(input.selected.option)).toBe(true);
      const beforeNativeStart = jest.fn(
        () => requestKey.mock.calls.length === 1 && !http.requests.length,
      );
      const send = createConversationPhotoImageSend({
        ...input,
        beforeNativeStart,
      });
      expect(await send()).toEqual({ status: 'answer', text: 'answer' });
      expect(beforeNativeStart).toHaveBeenCalledTimes(1);
      const decision = input.confirm.mock.calls[0]?.[0];
      expect(decision?.recipient).toBe(input.selected.recipient);
      const body = httpFixtures.jsonBody(http.requests[0]);
      expect(body).toEqual(
        id === 'anthropic-api'
          ? {
              model: 'synthetic',
              max_tokens: 2048,
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'image',
                      source: {
                        type: 'base64',
                        media_type: 'image/jpeg',
                        data: syntheticDirectJPEG,
                      },
                    },
                    { type: 'text', text: 'caption' },
                  ],
                },
              ],
            }
          : {
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/jpeg',
                        data: syntheticDirectJPEG,
                      },
                    },
                    { text: 'caption' },
                  ],
                },
              ],
            },
      );
    });
    it('rejects absent capability, declined consent, excess input and recipient mismatch before credential lookup', async () => {
      const { input, requestKey } = fixture(id, reply);
      input.confirm.mockResolvedValue(false);
      for (const invalid of [
        input,
        { ...input, prompt: 'x'.repeat(4001) },
        {
          ...input,
          jpegBase64: undefined,
          jpegBase64s: Array(4).fill(syntheticDirectJPEG),
        },
        { ...input, selected: { ...input.selected, recipient: 'other' } },
      ]) {
        await createConversationPhotoImageSend(invalid)();
      }
      expect(input.confirm).toHaveBeenCalledTimes(1);
      expect(requestKey).not.toHaveBeenCalled();
      const absent = fixture(id, reply, false);
      expect(canDiscloseDirectPhoto(absent.input.selected.option)).toBe(false);
      expect(absent.provider.searchPublicWeb).toBeUndefined();
      const send = createConversationPhotoImageSend(absent.input);
      expect(await send()).toEqual({ status: 'unsupported' });
    });
  },
);

const query = String(parsePublicWebQuery({ topics: ['sleep'] })!.query);
const citation = { url: 'https://example.org/source', title: 'Source' };
const searchReply = {
  type: 'message',
  stop_reason: 'end_turn',
  usage: { server_tool_use: { web_search_requests: 1 } },
  content: [
    {
      type: 'web_search_tool_result',
      content: [{ type: 'web_search_result', ...citation }],
    },
    {
      type: 'text',
      text: 'answer',
      citations: [{ type: 'web_search_result_location', ...citation }],
    },
  ],
};
const citedReply = { status: 200, json: searchReply };
it('accepts only controlled public topics and returns links without search history', async () => {
  const { provider, http, requestKey } = fixture('anthropic-api', citedReply);
  const search = provider.searchPublicWeb!;
  expect((await search({ query: 'unapproved free text' })).ok).toBe(false);
  expect(requestKey).not.toHaveBeenCalled();
  expect(await search({ query })).toEqual({
    ok: true,
    value: { callCount: 1, text: 'answer', citations: [citation] },
  });
  expect(httpFixtures.jsonBody(http.requests[0])).toEqual({
    model: 'synthetic',
    max_tokens: 2048,
    messages: [{ role: 'user', content: query }],
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1 }],
  });
  expect(
    fixture('gemini-api', citedReply).provider.searchPublicWeb,
  ).toBeUndefined();
});
it('reports search refusal separately and never invents an uncited result', async () => {
  for (const status of [400, 200]) {
    const { provider } = fixture('anthropic-api', {
      status,
      json: { ...searchReply, content: [] },
    });
    expect(await provider.searchPublicWeb!({ query })).toMatchObject({
      ok: false,
      error: {
        code: status === 400 ? 'unsupported_capability' : 'malformed_response',
      },
    });
  }
});

it('requires fresh consent for the exact public search recipient before dispatch', async () => {
  const run = publicEvidenceFixture();
  const { input, http } = fixture('anthropic-api', citedReply);
  const web = createPublicWebEvidence({ ...run, selected: input.selected })!;
  run.authorize.mockResolvedValueOnce('renewal_required');
  expect(await web.tool.search(run.request)).toEqual({
    status: 'consent_required',
  });
  expect(http.requests).toHaveLength(0);
  const batch = await web.tool.search(run.request);
  expect(run.authorize).toHaveBeenCalledWith(
    expect.objectContaining({
      recipient: input.selected.recipient + ' · 공개 웹검색',
    }),
  );
  expect(batch).toMatchObject({
    items: [{ locator: { sources: [citation] } }],
  });
  expect(http.requests).toHaveLength(1);
});
