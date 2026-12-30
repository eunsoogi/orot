import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type {
  ApiHttpStreamPacket,
  ApiKeyProviderId,
} from '../apiKeyProviderTypes';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';
import { streamFrame, streamKey } from '../testSupport/syntheticApiKeyStream';

const request = {
  messages: [{ role: 'user' as const, content: 'Synthetic question.' }],
};
const context = {
  ok: false,
  error: { code: 'context_limit', retryable: false },
};
const requestTooLarge = {
  type: 'error',
  error: { type: 'request_too_large', message: 'Synthetic private detail' },
};

function fixture(
  id: ApiKeyProviderId,
  status: number,
  json: unknown,
  packets: readonly ApiHttpStreamPacket[] = [],
) {
  const http = syntheticApiHttp({ status, json });
  const send = jest.fn(async function* () {
    yield* packets;
  });
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(id)!,
    modelId: 'synthetic-model',
    catalogModel: {
      id: 'synthetic-model',
      displayName: 'Synthetic Model',
      reportOutputMaximum: 23456,
    },
    modelDisplayName: 'Synthetic Model',
    requestKey: async () => streamKey,
    transport: http.transport,
    streamTransport: send,
  });
  return { provider, http, send };
}

test('Claude exact HTTP 413 type is a non-retryable input size refusal', async () => {
  const f = fixture('anthropic-api', 413, requestTooLarge);
  const result = await f.provider.generate(request);
  expect(result).toMatchObject(context);
  expect(JSON.stringify(result)).not.toContain('Synthetic private detail');
  expect(f.http.requests).toHaveLength(1);
});

test.each([
  ['anthropic-api', 413, {}, 'invalid_request'],
  [
    'anthropic-api',
    400,
    { error: { type: 'invalid_request_error', message: 'context window' } },
    'invalid_request',
  ],
  [
    'anthropic-api',
    429,
    { error: { type: 'rate_limit_error' } },
    'rate_limited',
  ],
  [
    'anthropic-api',
    503,
    { error: { type: 'overloaded_error' } },
    'provider_unavailable',
  ],
  [
    'gemini-api',
    400,
    { error: { status: 'INVALID_ARGUMENT', message: 'context window' } },
    'invalid_request',
  ],
  ['gemini-api', 413, {}, 'invalid_request'],
] as const)(
  'retains %s HTTP %i non-size or unproven failure',
  async (id, status, json, code) => {
    const f = fixture(id, status, json);
    await expect(f.provider.generate(request)).resolves.toMatchObject({
      ok: false,
      error: { code },
    });
    expect(f.http.requests).toHaveLength(1);
  },
);

test('Claude status-less SSE request-too-large type stays a size refusal', async () => {
  const f = fixture('anthropic-api', 200, {}, [
    { type: 'open' },
    streamFrame(requestTooLarge),
    { type: 'end' },
  ]);
  const events = [];
  for await (const event of f.provider.stream!(request)) events.push(event);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject(context);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.http.requests).toHaveLength(0);
});
