import {
  providerFailure,
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import { watchLookupAnswerStream } from '../src/langchain/lookupAnswerWatchdog';

type Result = ProviderResult<LanguageModelStreamEvent>;
type Progress = NonNullable<LanguageModelExecutionOptions['onProgress']>;
const limits = { firstProgressMs: 120_000, progressGapMs: 30_000 };
const response = { text: 'final', toolCalls: [], finishReason: 'complete' as const };

/** A deterministic producer that the test feeds and that never settles on its own. */
function producer() {
  const queue: Result[] = [];
  let wake: (() => void) | undefined;
  const opened: { signal: AbortSignal; progress: Progress }[] = [];
  let returned = 0;
  return {
    opened,
    get returned() {
      return returned;
    },
    push(result: Result) {
      queue.push(result);
      wake?.();
    },
    open(signal: AbortSignal, progress: Progress): AsyncIterable<Result> {
      opened.push({ signal, progress });
      return {
        [Symbol.asyncIterator]: () => ({
          async next() {
            while (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
            return { done: false, value: queue.shift()! };
          },
          async return() {
            returned += 1;
            return { done: true as const, value: undefined };
          },
        }),
      };
    },
  };
}

function consume(source: AsyncIterable<Result>) {
  const seen: Result[] = [];
  const done = (async () => {
    for await (const result of source) seen.push(result);
  })();
  return { seen, done };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('identical or empty snapshots are not progress', async () => {
  const source = producer();
  const parent = new AbortController();
  const { seen, done } = consume(watchLookupAnswerStream(source.open, limits, parent.signal));
  await jest.advanceTimersByTimeAsync(1_000);
  source.push(providerSuccess({ type: 'text_snapshot', text: 'a' }));
  await jest.advanceTimersByTimeAsync(20_000);
  source.push(providerSuccess({ type: 'text_snapshot', text: 'a' }));
  source.push(providerSuccess({ type: 'text_delta', text: '' }));
  await jest.advanceTimersByTimeAsync(9_999);
  expect(source.opened[0]?.signal.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  await done;
  expect(seen.at(-1)).toMatchObject({ ok: false, error: { code: 'response_stalled' } });
  expect(source.opened[0]?.signal.aborted).toBe(true);
  expect(parent.signal.aborted).toBe(false);
  expect(source.returned).toBe(1);
});

test.each(['reasoning', 'tool_arguments', 'text'] as const)(
  'reported %s output extends the limit',
  async (kind) => {
    const source = producer();
    const { seen, done } = consume(watchLookupAnswerStream(source.open, limits));
    for (let elapsed = 0; elapsed < 300_000; elapsed += 29_999) {
      await jest.advanceTimersByTimeAsync(29_999);
      source.opened[0]!.progress(kind);
    }
    source.push(providerSuccess({ type: 'completed', response }));
    await done;
    expect(seen).toEqual([providerSuccess({ type: 'completed', response })]);
    expect(source.opened[0]?.signal.aborted).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  },
);

test('a streamed tool call is progress and a provider failure passes through unchanged', async () => {
  const source = producer();
  const { seen, done } = consume(watchLookupAnswerStream(source.open, limits));
  await jest.advanceTimersByTimeAsync(119_000);
  source.push(
    providerSuccess({
      type: 'tool_call',
      toolCall: { id: 'call', name: 'read_records', arguments: {} },
    }),
  );
  await jest.advanceTimersByTimeAsync(29_000);
  const failure = providerFailure({ code: 'rate_limited', message: 'limit', retryable: true });
  source.push(failure);
  await done;
  expect(seen.at(-1)).toEqual(failure);
  expect(source.opened[0]?.signal.aborted).toBe(false);
});

test('a late result after the stall and later progress are ignored', async () => {
  const source = producer();
  const { seen, done } = consume(watchLookupAnswerStream(source.open, limits));
  await jest.advanceTimersByTimeAsync(120_000);
  await done;
  source.opened[0]!.progress('text');
  source.push(providerSuccess({ type: 'completed', response }));
  await jest.advanceTimersByTimeAsync(1);
  expect(seen).toEqual([
    expect.objectContaining({
      ok: false,
      error: expect.objectContaining({ code: 'response_stalled' }),
    }),
  ]);
  expect(jest.getTimerCount()).toBe(0);
});

test('Stop ends the wait without a stall and aborts the call', async () => {
  const source = producer();
  const parent = new AbortController();
  const { seen, done } = consume(watchLookupAnswerStream(source.open, limits, parent.signal));
  await jest.advanceTimersByTimeAsync(10_000);
  parent.abort();
  await done;
  expect(seen).toEqual([]);
  expect(source.opened[0]?.signal.aborted).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
});
