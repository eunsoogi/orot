import { createChatGPTPlanProvider } from '../src/provider';
import { FakeBridge, baseRequest } from './providerTestSupport';
import type { ChatGPTPlanNativeEvent } from '../src/native-contract';

function fixture(usage: unknown) {
  const bridge = new FakeBridge(async (requestId, target) => {
    target.emit({ requestId, type: 'completed', text: '', usage } as ChatGPTPlanNativeEvent);
  });
  return {
    bridge,
    provider: createChatGPTPlanProvider({
      bridge,
      issuedClientID: 'synthetic-account',
      model: { slug: 'synthetic', displayName: 'Synthetic' },
    }),
  };
}

describe('ChatGPT terminal token usage', () => {
  it.each([undefined, null])('keeps absent usage absent: %p', async (usage) => {
    const { provider, bridge } = fixture(usage);
    const result = await provider.generate(baseRequest);
    expect(result).toEqual({
      ok: true,
      value: { text: '', toolCalls: [], finishReason: 'complete' },
    });
    expect(bridge.started).toHaveLength(1);
  });

  it('copies the closed usage shape in stream and generate responses', async () => {
    const usage = { inputTokens: 9, outputTokens: 3, totalTokens: 12 };
    const { provider, bridge } = fixture({ ...usage, privateDiagnostic: 'discard' });
    await expect(provider.generate(baseRequest)).resolves.toMatchObject({
      ok: true,
      value: { usage },
    });
    const events = [];
    for await (const event of provider.stream!(baseRequest)) events.push(event);
    expect(events).toEqual([
      {
        ok: true,
        value: {
          type: 'completed',
          response: {
            text: '',
            toolCalls: [],
            finishReason: 'complete',
            usage,
          },
        },
      },
    ]);
    expect(bridge.started).toHaveLength(2);
    expect(bridge.cancelled).toEqual([]);
  });

  it.each([0, 9, undefined, null, -1, 10, true, '3', 1.5, Infinity])(
    'keeps optional cache reads bounded without losing the answer: %p',
    async (cachedInputTokens) => {
      const counts = { inputTokens: 9, outputTokens: 3, totalTokens: 12 };
      const { provider } = fixture({ ...counts, cachedInputTokens });
      const expected =
        cachedInputTokens === 0 || cachedInputTokens === 9
          ? { ...counts, cachedInputTokens }
          : counts;
      const result = await provider.generate(baseRequest);
      expect(result).toEqual({
        ok: true,
        value: {
          text: '',
          toolCalls: [],
          finishReason: 'complete',
          usage: expected,
        },
      });
    },
  );

  it('preserves usage while the terminal tool calls are delivered before the response', async () => {
    const usage = { inputTokens: 9, outputTokens: 3, totalTokens: 12 };
    const bridge = new FakeBridge(async (requestId, target) => {
      target.emit({
        requestId,
        type: 'completed',
        text: '',
        usage,
        toolCalls: [{ id: 'call', name: 'lookup', arguments: '{}' }],
      });
    });
    const provider = createChatGPTPlanProvider({
      bridge,
      issuedClientID: 'synthetic-account',
      model: { slug: 'synthetic', displayName: 'Synthetic' },
    });
    const events = [];
    for await (const event of provider.stream!(baseRequest)) events.push(event);
    expect(events).toEqual([
      {
        ok: true,
        value: { type: 'tool_call', toolCall: { id: 'call', name: 'lookup', arguments: {} } },
      },
      {
        ok: true,
        value: {
          type: 'completed',
          response: {
            text: '',
            toolCalls: [{ id: 'call', name: 'lookup', arguments: {} }],
            finishReason: 'tool_calls',
            usage,
          },
        },
      },
    ]);
    expect(bridge.started).toHaveLength(1);
    expect(bridge.cancelled).toEqual([]);
  });

  it.each([
    [],
    true,
    'usage',
    {},
    { inputTokens: 1, outputTokens: 2 },
    { inputTokens: true, outputTokens: 2, totalTokens: 3 },
    { inputTokens: '1', outputTokens: 2, totalTokens: 3 },
    { inputTokens: -1, outputTokens: 2, totalTokens: 1 },
    { inputTokens: 1.5, outputTokens: 2, totalTokens: 3.5 },
    { inputTokens: Infinity, outputTokens: 2, totalTokens: Infinity },
    {
      inputTokens: Number.MAX_SAFE_INTEGER + 1,
      outputTokens: 0,
      totalTokens: Number.MAX_SAFE_INTEGER + 1,
    },
  ])('rejects malformed usage without a retry: %p', async (usage) => {
    const { provider, bridge } = fixture(usage);
    await expect(provider.generate(baseRequest)).resolves.toMatchObject({
      ok: false,
      error: { code: 'malformed_response', retryable: false },
    });
    expect(bridge.started).toHaveLength(1);
  });
});
