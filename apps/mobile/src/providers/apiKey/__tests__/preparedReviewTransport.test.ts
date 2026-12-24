import { deferred } from '../../../../test-support/deferred';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { streamFrame } from '../testSupport/syntheticApiKeyStream';

test.each(['anthropic-api', 'gemini-api'] as const)(
  'does not acknowledge or send a review retired during %s key lookup',
  async id => {
    const key = deferred<string>();
    const transport = jest.fn();
    const streamTransport = jest.fn(async function* () {
      yield { type: 'end' } as const;
    });
    const requestKey = jest.fn(() => key.promise);
    const adapter = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviderDescriptor(id)!,
      modelId: 'selected-model',
      modelDisplayName: 'Selected model',
      requestKey,
      transport,
      streamTransport,
    });
    const controller = new AbortController();
    const onTransportDispatch = jest.fn();
    const iterator = adapter.stream!(
      { messages: [{ role: 'user', content: 'Synthetic preview' }] },
      { signal: controller.signal, onTransportDispatch },
    )[Symbol.asyncIterator]();
    const pending = iterator.next();
    expect(requestKey).toHaveBeenCalledTimes(1);
    expect(onTransportDispatch).not.toHaveBeenCalled();
    controller.abort();
    key.resolve('synthetic-credential');
    const result = await pending;
    expect(result.value).toMatchObject({
      ok: false,
      error: {
        code: 'provider_unavailable',
        message: expect.stringContaining('(cancelled)'),
      },
    });
    expect(streamTransport).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(onTransportDispatch).not.toHaveBeenCalled();
  },
);

test('distinguishes adapter handoff from visible model output', async () => {
  const key = deferred<string>();
  const headers = deferred<void>();
  const output = deferred<void>();
  const handoff = deferred<void>();
  const headersRead = deferred<void>();
  const trace: string[] = [];
  const transport = jest.fn();
  const adapter = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor('gemini-api')!,
    modelId: 'selected-model',
    modelDisplayName: 'Selected model',
    requestKey: () => key.promise,
    transport,
    async *streamTransport(_request, _signal, options) {
      expect(options?.watchedAnswer).toBe(true);
      options?.onTransportDispatch?.();
      handoff.resolve();
      await headers.promise;
      yield { type: 'open' };
      headersRead.resolve();
      await output.promise;
      yield streamFrame({
        candidates: [{ content: { parts: [{ text: 'Synthetic output' }] } }],
      });
      yield streamFrame({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: ' continues' }] },
          },
        ],
      });
      yield { type: 'end' };
    },
  });
  const stream = adapter.stream!(
    { messages: [{ role: 'user', content: 'Synthetic question' }] },
    {
      callSignal: new AbortController().signal,
      onTransportDispatch: () => trace.push('handoff'),
      onResponseStarted: () => trace.push('first output'),
    },
  )[Symbol.asyncIterator]();
  const first = stream.next();
  expect(trace).toEqual([]);
  key.resolve('synthetic-credential');
  await handoff.promise;
  expect(trace).toEqual(['handoff']);
  headers.resolve();
  await headersRead.promise;
  expect(trace).toEqual(['handoff']);
  output.resolve();
  expect((await first).value).toMatchObject({
    ok: true,
    value: { type: 'text_delta', text: 'Synthetic output' },
  });
  expect(trace).toEqual(['handoff', 'first output']);
  expect((await stream.next()).value).toMatchObject({
    ok: true,
    value: { type: 'text_delta', text: ' continues' },
  });
  expect((await stream.next()).done).toBe(false);
  expect((await stream.next()).done).toBe(true);
  expect(trace).toEqual(['handoff', 'first output']);
  expect(transport).not.toHaveBeenCalled();
});
