import type {
  LanguageModelStreamEvent,
  ProviderResult,
} from '@orot/model-runtime';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type {
  ApiHttpRequest,
  ApiHttpStreamPacket,
  ApiHttpStreamTransport,
  ApiKeyProviderId,
} from '../apiKeyProviderTypes';
import { streamApiKeyResponse } from '../apiKeyStreamResponse';
import { jsonBody } from '../testSupport/syntheticApiHttp';
import {
  streamCases as cases,
  streamFrame as frame,
  streamKey as key,
  streamRequest,
  streamToolCall as toolCall,
} from '../testSupport/syntheticApiKeyStream';

function fixture(
  id: ApiKeyProviderId,
  packets: readonly ApiHttpStreamPacket[],
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const requests: ApiHttpRequest[] = [];
  const released = jest.fn();
  const transport: ApiHttpStreamTransport = async function* (outbound) {
    requests.push(outbound);
    try {
      for (const packet of packets) yield packet;
    } finally {
      released();
    }
  };
  return {
    stream: streamApiKeyResponse(
      {
        descriptor,
        modelId: 'synthetic-model',
        requestKey: async () => key,
        streamTransport: transport,
      },
      descriptor.wire.stream!,
    ),
    requests,
    released,
  };
}

async function collect(
  iterable: AsyncIterable<ProviderResult<LanguageModelStreamEvent>>,
) {
  const events: ProviderResult<LanguageModelStreamEvent>[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

it('keeps Gemini terminal content and trailing usage, then ignores later candidate parts', async () => {
  const f = fixture('gemini-api', [
    frame({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { text: '안녕하세요' },
              {
                functionCall: {
                  id: toolCall.id,
                  name: toolCall.name,
                  args: toolCall.arguments,
                },
              },
            ],
          },
        },
      ],
    }),
    frame(cases.find(({ id }) => id === 'gemini-api')!.frames.at(-1)),
    frame({
      candidates: [
        {
          finishReason: 'MAX_TOKENS',
          content: {
            parts: [
              { text: 'late-output-marker' },
              {
                functionCall: {
                  id: 'late-call',
                  name: 'read_records',
                  args: {},
                },
              },
            ],
          },
        },
      ],
    }),
    { type: 'end' },
  ]);
  expect(await collect(f.stream(streamRequest))).toEqual([
    { ok: true, value: { type: 'text_delta', text: '안녕하세요' } },
    { ok: true, value: { type: 'tool_call', toolCall } },
    {
      ok: true,
      value: {
        type: 'completed',
        response: {
          text: '안녕하세요',
          toolCalls: [toolCall],
          finishReason: 'tool_calls',
          usage: { inputTokens: 7, outputTokens: 3, totalTokens: 10 },
        },
      },
    },
  ]);
});

describe.each(cases)(
  'SSE for $id',
  ({ id, frames, truncated, url, authHeader, error }) => {
    // This low-level SSE boundary receives the already prepared wire request.
    const request =
      id === 'anthropic-api'
        ? { ...streamRequest, maxOutputTokens: 23_456 }
        : streamRequest;
    it('emits text before completion, then a whole tool call once with a matching terminal response', async () => {
      const f = fixture(id, [
        { type: 'open' },
        ...frames.map(frame),
        { type: 'end' },
      ]);
      const started = jest.fn();
      expect(
        await collect(f.stream(request, { onResponseStarted: started })),
      ).toEqual([
        { ok: true, value: { type: 'text_delta', text: '안녕' } },
        { ok: true, value: { type: 'text_delta', text: '하세요' } },
        { ok: true, value: { type: 'tool_call', toolCall } },
        {
          ok: true,
          value: {
            type: 'completed',
            response: {
              text: '안녕하세요',
              toolCalls: [toolCall],
              finishReason: 'tool_calls',
              usage: { inputTokens: 7, outputTokens: 3, totalTokens: 10 },
            },
          },
        },
      ]);
      expect(started).toHaveBeenCalledTimes(1);
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]).toMatchObject({
        method: 'POST',
        url,
        headers: { accept: 'text/event-stream', ...authHeader },
      });
      expect(f.requests[0]!.url).not.toContain(key);
      expect(f.requests[0]!.body).not.toContain(key);
      if (id === 'anthropic-api')
        expect(jsonBody(f.requests[0]!)).toMatchObject({
          stream: true,
          max_tokens: 23_456,
        });
    });

    it('drops the unfinished response and any tool calls without a terminal vendor event', async () => {
      const f = fixture(id, [
        { type: 'open' },
        ...truncated.map(frame),
        { type: 'end' },
      ]);
      const result = await collect(f.stream(request));
      expect(
        result.map(event => (event.ok ? event.value.type : event.error.code)),
      ).toEqual(['text_delta', 'text_delta', 'provider_unavailable']);
      expect(result.at(-1)).toMatchObject({ error: { retryable: true } });
    });

    it('does not deliver queued chunks after cancellation and releases the response iterator', async () => {
      const f = fixture(id, [
        { type: 'open' },
        ...frames.map(frame),
        { type: 'end' },
      ]);
      const controller = new AbortController();
      const stream = f.stream(request, { signal: controller.signal });
      const iterator = stream[Symbol.asyncIterator]();
      await expect(iterator.next()).resolves.toMatchObject({
        value: { ok: true, value: { type: 'text_delta', text: '안녕' } },
      });
      controller.abort();
      await expect(iterator.next()).resolves.toMatchObject({
        value: {
          ok: false,
          error: { code: 'provider_unavailable', retryable: false },
        },
      });
      await expect(iterator.next()).resolves.toEqual({
        done: true,
        value: undefined,
      });
      expect(f.released).toHaveBeenCalledTimes(1);
    });

    it.each(['event', 'http'] as const)(
      'normalizes %s failures without leaking diagnostics',
      async failure => {
        const packet: ApiHttpStreamPacket =
          failure === 'event'
            ? frame(error)
            : { type: 'httpError', status: 503, body: JSON.stringify(error) };
        const result = await collect(fixture(id, [packet]).stream(request));
        expect(result).toEqual([
          {
            ok: false,
            error: expect.objectContaining({
              code: 'provider_unavailable',
              retryable: true,
            }),
          },
        ]);
        expect(JSON.stringify(result)).not.toContain(key);
      },
    );

    it('checks tool arguments before releasing any call', async () => {
      const f = fixture(id, [...frames.map(frame), { type: 'end' }]);
      const properties = { count: { type: 'string' } };
      const inputSchema = { type: 'object', properties };
      const events = await collect(
        f.stream({
          ...request,
          tools: [{ ...request.tools![0]!, inputSchema }],
          responseFormat: { name: 'schema', schema: {} },
        }),
      );
      expect(events).toMatchObject([
        { ok: false, error: { code: 'malformed_response' } },
      ]);
    });
  },
);
