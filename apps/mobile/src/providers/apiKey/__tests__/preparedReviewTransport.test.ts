import { deferred } from '../../../../test-support/deferred';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';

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
