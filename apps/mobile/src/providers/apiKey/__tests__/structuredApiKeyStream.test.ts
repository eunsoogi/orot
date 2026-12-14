import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiHttpRequest, ApiKeyProviderId } from '../apiKeyProviderTypes';
import {
  streamCases,
  streamFrame,
  streamKey,
  streamRequest,
} from '../testSupport/syntheticApiKeyStream';
import { jsonBody } from '../testSupport/syntheticApiHttp';

// Split inside the answer value so neither fragment is valid JSON by itself.
function fragments(id: ApiKeyProviderId, tail: string, limited: boolean) {
  const chunks = ['{"answer":', tail];
  return id === 'anthropic-api'
    ? [
        { type: 'message_start', message: { type: 'message' } },
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        },
        ...chunks.map(text => ({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text },
        })),
        { type: 'content_block_stop', index: 0 },
        {
          type: 'message_delta',
          delta: { stop_reason: limited ? 'max_tokens' : 'end_turn' },
        },
        { type: 'message_stop' },
      ]
    : [
        ...chunks.map(text => ({
          candidates: [{ content: { parts: [{ text }] } }],
        })),
        { candidates: [{ finishReason: limited ? 'MAX_TOKENS' : 'STOP' }] },
      ];
}

describe.each(streamCases)('structured streaming for $id', ({ id }) => {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const schema = {
    type: 'object',
    properties: { answer: { type: 'string' } },
    required: ['answer'],
    additionalProperties: false,
  };
  async function run(tail: string, limited = false) {
    const sent: ApiHttpRequest[] = [];
    const provider = createApiKeyLanguageModelProvider({
      descriptor: {
        ...descriptor,
        capabilities: {
          ...descriptor.capabilities,
          streaming: true,
          structuredOutputStreaming: true,
        },
      },
      modelId: 'synthetic-model',
      modelDisplayName: 'Synthetic',
      requestKey: async () => streamKey,
      streamTransport: async function* (request) {
        sent.push(request);
        for (const part of fragments(id, tail, limited))
          yield streamFrame(part);
        yield { type: 'end' };
      },
    });
    const events = [];
    for await (const event of provider.stream!({
      messages: streamRequest.messages,
      responseFormat: { name: 'answer', schema },
    }))
      events.push(event);
    return { events, body: jsonBody(sent[0]!) };
  }

  it('passes the schema to the wire and emits only the validated terminal object', async () => {
    const { events, body } = await run('"verified"}');
    expect(body).toMatchObject(
      id === 'anthropic-api'
        ? {
            stream: true,
            output_config: { format: { type: 'json_schema', schema } },
          }
        : {
            generationConfig: {
              responseMimeType: 'application/json',
              responseJsonSchema: schema,
            },
          },
    );
    expect(events).toEqual([
      {
        ok: true,
        value: {
          type: 'completed',
          response: expect.objectContaining({
            structuredOutput: { answer: 'verified' },
          }),
        },
      },
    ]);
  });

  it.each([
    ['invalid JSON', '"unfinished', false],
    ['wrong type', '42}', false],
    ['token limit', '"unfinished"}', true],
  ] as const)(
    'rejects %s without releasing raw content',
    async (_, tail, limited) => {
      const { events } = await run(tail, limited);
      expect(events).toEqual([
        {
          ok: false,
          error: expect.objectContaining({ code: 'malformed_response' }),
        },
      ]);
      expect(JSON.stringify(events)).not.toContain('unfinished');
    },
  );
});
