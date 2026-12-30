import { guardProviderAuthorization } from '../src/multiAgent/authorizedProvider';
import { makeProvider } from './multiAgent-external-evidence-fixtures';

// Custom current-only ports have no event subscription. A received answer stays, but
// retained native work is aborted and the same workflow child sends nothing more.
test.each(['generate', 'stream'] as const)(
  '%s currentness loss aborts retained work before the parent run ends',
  async (mode) => {
    const { provider } = makeProvider(['Synthetic']);
    const original = provider.generate;
    let current = true;
    let nativeSignal: AbortSignal | undefined;
    const native = jest.fn();
    provider.generate = async (request, options) => {
      native();
      nativeSignal = options?.signal;
      const result = await original(request, options);
      current = false;
      return result;
    };
    provider.stream = async function* (_request, options) {
      native();
      nativeSignal = options?.signal;
      current = false;
      yield { ok: true, value: { type: 'text_delta', text: 'Never completed' } };
    };
    const parent = new AbortController();
    const guarded = guardProviderAuthorization(provider, () => current);
    const request = { messages: [{ role: 'user' as const, content: 'Synthetic' }] };
    if (mode === 'generate') {
      await expect(
        guarded.provider.generate(request, { signal: parent.signal }),
      ).resolves.toMatchObject({ ok: true });
    } else {
      const drain = async () => {
        for await (const event of guarded.provider.stream!(request, { signal: parent.signal }))
          expect(event.ok).toBe(true);
      };
      await expect(drain()).rejects.toThrow();
    }
    expect(guarded.wasDenied()).toBe(mode === 'stream');
    expect(nativeSignal?.aborted).toBe(true);
    expect(parent.signal.aborted).toBe(false);
    current = true;
    const replacement = guardProviderAuthorization(provider, () => current);
    await expect(
      replacement.provider.generate(request, { signal: parent.signal }),
    ).rejects.toThrow();
    expect(native).toHaveBeenCalledTimes(1);
    parent.abort();
  },
);

test.each(['nothing', 'text', 'answer'] as const)(
  'a stream that lost its grant ends as an answer only after a complete one (%s received)',
  async (received) => {
    const { provider } = makeProvider(['Synthetic']);
    let current = true;
    let nativeSignal: AbortSignal | undefined;
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    provider.stream = async function* (_request, options) {
      nativeSignal = options?.signal;
      if (received === 'text')
        yield { ok: true, value: { type: 'text_delta', text: 'Before revoke' } };
      if (received === 'answer')
        yield {
          ok: true,
          value: {
            type: 'completed',
            response: { text: 'Before revoke', finishReason: 'complete', toolCalls: [] },
          },
        };
      await waiting;
    };
    const parent = new AbortController();
    const guarded = guardProviderAuthorization(provider, () => current);
    const request = { messages: [{ role: 'user' as const, content: 'Synthetic' }] };
    const iterator = guarded.provider.stream!(request, { signal: parent.signal })[
      Symbol.asyncIterator
    ]();
    if (received !== 'nothing') expect((await iterator.next()).done).toBe(false);
    const terminal = iterator.next();
    current = false;
    finish();
    if (received === 'answer') await expect(terminal).resolves.toMatchObject({ done: true });
    else await expect(terminal).rejects.toThrow();
    expect(nativeSignal?.aborted).toBe(true);
    expect(parent.signal.aborted).toBe(false);
    expect(guarded.wasDenied()).toBe(received !== 'answer');
    current = true;
    const replacement = guardProviderAuthorization(provider, () => current);
    await expect(
      replacement.provider.generate(request, { signal: parent.signal }),
    ).rejects.toThrow();
    parent.abort();
  },
);
