import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';

const key = 'synthetic-shared-key-123';
const question = {
  messages: [{ role: 'user' as const, content: 'Synthetic question.' }],
};
const okBodies = {
  'anthropic-api': {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Synthetic answer.' }],
  },
  'gemini-api': {
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: 'Synthetic answer.' }] },
      },
    ],
  },
};

describe.each(
  apiKeyProviders.map(descriptor => [descriptor.id, descriptor] as const),
)('shared API-key provider for %s', (id, descriptor) => {
  const create = (
    http: ReturnType<typeof syntheticApiHttp>,
    requestKey = async () => key as string | null,
  ) =>
    createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'synthetic-model',
      catalogModel: {
        id: 'synthetic-model',
        displayName: 'Synthetic Model',
        reportOutputMaximum: 23456,
      },
      modelDisplayName: 'Synthetic Model',
      requestKey,
      transport: http.transport,
    });

  it('declares the verified capability surface and a registry-owned id', () => {
    const provider = create(syntheticApiHttp());
    expect(provider.id).toBe(id);
    expect(provider.capabilities).toEqual({
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: true,
      structuredOutputStreaming: false,
      orderedStructuredStream: true,
      providerDefaultReportOutput:
        id === 'anthropic-api' ? 'declared-maximum' : true,
      ...(id === 'anthropic-api'
        ? { providerReportInputWindow: 'catalog-input' }
        : {}),
      toolCalling: true,
      orderedConversationPrefix: true,
      toolChoiceNone: true,
      // Anthropic API version 2026-10-21 removes `temperature`.
      requestControls:
        id === 'anthropic-api'
          ? ['maxOutputTokens']
          : ['maxOutputTokens', 'temperature'],
    });
    expect(typeof provider.stream).toBe('function');
  });

  it('sends one request and returns the parsed answer', async () => {
    const http = syntheticApiHttp({ status: 200, json: okBodies[id] });
    const started = jest.fn();
    const result = await create(http).generate(question, {
      onResponseStarted: started,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        text: 'Synthetic answer.',
        toolCalls: [],
        finishReason: 'complete',
      },
    });
    expect(http.requests).toHaveLength(1);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it('rejects an omitted mandatory call, without retrying or returning the model text', async () => {
    const http = syntheticApiHttp({ status: 200, json: okBodies[id] });
    const result = await create(http).generate({
      ...question,
      toolChoice: 'required',
      tools: [
        {
          name: 'read_synthetic',
          description: 'Synthetic evidence.',
          inputSchema: { type: 'object' },
        },
      ],
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'required_tool_missing',
        message: 'The model did not call a required tool.',
        retryable: false,
      },
    });
    expect(http.requests).toHaveLength(1);
  });

  it.each([
    [401, 'authentication_required', false],
    [403, 'credential_unavailable', false],
    [402, 'rate_limited', false],
    [429, 'rate_limited', true],
    [503, 'provider_unavailable', true],
  ])(
    'maps HTTP %i to %s without exposing the key',
    async (status, code, retryable) => {
      const http = syntheticApiHttp({
        status,
        json: { error: { message: `echo ${key}` } },
      });
      const result = await create(http).generate(question);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toMatchObject({ code, retryable });
      expect(JSON.stringify(result)).not.toContain(key);
    },
  );

  it('reports an offline device as a retryable network failure', async () => {
    const result = await create(syntheticApiHttp('offline')).generate(question);
    expect(!result.ok && result.error).toMatchObject({
      code: 'provider_unavailable',
      retryable: true,
      message: expect.stringContaining('network'),
    });
  });

  it('refuses to send without a current key or with image input', async () => {
    const http = syntheticApiHttp();
    const missing = await create(http, async () => null).generate(question);
    expect(!missing.ok && missing.error.code).toBe('credential_unavailable');
    const image = await create(http).generate({
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              data: new Uint8Array([1]),
              mediaType: 'image/jpeg',
            },
          ],
        },
      ],
    });
    expect(!image.ok && image.error.code).toBe('unsupported_input');
    expect(http.requests).toHaveLength(0);
  });

  it('does not dispatch after cancellation', async () => {
    const http = syntheticApiHttp();
    const controller = new AbortController();
    controller.abort();
    const result = await create(http).generate(question, {
      signal: controller.signal,
    });
    expect(result.ok).toBe(false);
    expect(http.requests).toHaveLength(0);
  });
});

test.each([
  undefined,
  { id: 'other-model', displayName: 'Other', reportOutputMaximum: 23456 },
])(
  'Claude rejects missing selected maximum %p before sending a request',
  async catalogModel => {
    const http = syntheticApiHttp();
    const streamTransport = jest.fn(async function* () {
      yield { type: 'end' as const };
    });
    const provider = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviders.find(item => item.id === 'anthropic-api')!,
      modelId: 'synthetic-model',
      modelDisplayName: 'Synthetic Model',
      catalogModel,
      requestKey: async () => key,
      transport: http.transport,
      streamTransport,
    });
    const failure = {
      ok: false,
      error: { code: 'provider_catalog_refresh_required' },
    };
    expect(await provider.generate(question)).toMatchObject(failure);
    const events = [];
    for await (const event of provider.stream!(question)) events.push(event);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject(failure);
    expect(http.requests).toHaveLength(0);
    expect(streamTransport).not.toHaveBeenCalled();
  },
);
