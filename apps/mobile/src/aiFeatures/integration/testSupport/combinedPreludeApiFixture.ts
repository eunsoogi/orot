import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  syntheticApiHttp,
  jsonBody,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  streamFrame,
  streamKey,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';

export function combinedPreludeApiFixture(
  route: 'claude' | 'gemini',
  opening: string,
  verdict: 'ALLOW' | 'DENY',
) {
  const claude = route === 'claude';
  const descriptor = apiKeyProviderDescriptor(
    claude ? 'anthropic-api' : 'gemini-api',
  )!;
  const name = 'propose_conversation_template';
  const args = { intent: 'ordinary', opening, openingLayout: 'plain' };
  const id = 'synthetic-tool';
  const http = syntheticApiHttp({
    status: 200,
    json: claude
      ? {
          type: 'message',
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', id, name, input: args }],
        }
      : {
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ functionCall: { id, name, args } }] },
            },
          ],
        },
  });
  const review = jest.fn();
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: 'selected-model',
    modelDisplayName: 'Synthetic selected model',
    requestKey: async () => streamKey,
    transport: http.transport,
    async *streamTransport(request) {
      review(jsonBody(request));
      yield { type: 'open' };
      const frames = claude
        ? [
            { type: 'message_start', message: { type: 'message' } },
            {
              type: 'content_block_start',
              index: 0,
              content_block: { type: 'text', text: '' },
            },
            {
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: verdict },
            },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
            { type: 'message_stop' },
          ]
        : [
            {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: verdict }] },
                },
              ],
            },
          ];
      for (const frame of frames) yield streamFrame(frame);
      yield { type: 'end' };
    },
  });
  return {
    provider,
    calls: () => http.requests.length,
    reviews: () => review.mock.calls.length,
    assertRequest(question: string) {
      const body = JSON.stringify(jsonBody(http.requests[0]));
      expect(body).toContain(question);
      expect(body).toContain(name);
      expect(body).toContain('openingLayout');
    },
  };
}
