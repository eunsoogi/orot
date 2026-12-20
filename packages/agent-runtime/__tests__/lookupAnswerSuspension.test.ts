import { providerSuccess } from '@orot/model-runtime';
import { watchLookupAnswerStream } from '../src/langchain/lookupAnswerWatchdog';
import { run } from './lookupAnswerFixture';

/** A suspended app: the wall clock moves while no timer or event runs. */
const suspend = (ms: number) => jest.setSystemTime(Date.now() + ms);
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const limits = { firstProgressMs: 120_000, progressGapMs: 30_000 };

/** A reply the test feeds one text delta at a time. */
function reply() {
  const waiting: ((text: string | undefined) => void)[] = [];
  const queued: (string | undefined)[] = [];
  let signal: AbortSignal | undefined;
  const open = (call: AbortSignal) => {
    signal = call;
    return (async function* () {
      while (true) {
        const text = queued.length
          ? queued.shift()
          : await new Promise<string | undefined>((resolve) => waiting.push(resolve));
        if (text === undefined) break;
        yield providerSuccess({ type: 'text_delta', text });
      }
      yield providerSuccess({
        type: 'completed',
        response: { text: 'final', toolCalls: [], finishReason: 'complete' as const },
      });
    })();
  };
  const send = (text?: string) => {
    const next = waiting.shift();
    if (next) next(text);
    else queued.push(text);
  };
  let draft = '';
  const seen: { ok: boolean; type?: string }[] = [];
  const done = (async () => {
    for await (const result of watchLookupAnswerStream(open, limits)) {
      if (result.ok && result.value.type === 'text_delta') draft += result.value.text;
      if (!result.ok) draft = '';
      seen.push(result.ok ? { ok: true, type: result.value.type } : { ok: false });
    }
  })();
  return { send, seen, done, draft: () => draft, aborted: () => signal?.aborted === true };
}

beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
afterEach(() => jest.useRealTimers());

describe('time the app could not run is not silence', () => {
  test.each([101, 900, 1_099, 1_100, 1_101, 300_000])(
    'timer first after a %i ms pause keeps the draft and queued text',
    async (pause) => {
      const r = reply();
      r.send('shown');
      await advance(29_900);
      expect(r.draft()).toBe('shown');
      // Fake timers shift deadlines with system time. Consume the last 100 ms
      // of the pause by firing the due timer at exactly 29,900 + pause.
      suspend(pause - 100);
      await advance(100);
      expect(r.aborted()).toBe(false);
      expect(r.draft()).toBe('shown');
      r.send(' queued');
      await advance(0);
      expect(r.draft()).toBe('shown queued');
      await advance(29_999);
      expect(r.aborted()).toBe(false);
      await advance(1);
      await r.done;
      expect(r.aborted()).toBe(true);
      expect(r.seen.filter((event) => !event.ok)).toHaveLength(1);
    },
  );

  test('an overdue final timer without queued progress still ends the reply', async () => {
    const r = reply();
    r.send('shown');
    await advance(29_900);
    suspend(800);
    await advance(100);
    expect(r.aborted()).toBe(false);
    await jest.advanceTimersToNextTimerAsync();
    await r.done;
    expect(r.aborted()).toBe(true);
    expect(r.seen.filter((event) => !event.ok)).toHaveLength(1);
  });

  test('stopped past the limit, a queued delta after the return keeps the reply', async () => {
    const r = reply();
    r.send('shown');
    await advance(10_000);
    suspend(600_000);
    // The overdue step runs first; it never expires the limit by itself.
    await advance(1_000);
    expect(r.aborted()).toBe(false);
    r.send('queued');
    await advance(limits.progressGapMs - 1);
    r.send();
    await r.done;
    expect(r.aborted()).toBe(false);
    expect(r.seen.at(-1)).toEqual({ ok: true, type: 'completed' });
    expect(r.seen.some((result) => !result.ok)).toBe(false);
  });

  test('quiet after the return, the rest of the gap stops it exactly once', async () => {
    const r = reply();
    r.send('shown');
    await advance(10_000);
    suspend(600_000);
    // Ten seconds counted, then one planned share for the late step.
    await advance(1_000);
    await advance(limits.progressGapMs - 11_000 - 1);
    expect(r.aborted()).toBe(false);
    await advance(1);
    await r.done;
    expect(r.aborted()).toBe(true);
    expect(r.seen.filter((result) => !result.ok)).toHaveLength(1);
  });

  test('several stops each count only their planned share', async () => {
    const r = reply();
    r.send('shown');
    for (let index = 0; index < 3; index += 1) {
      await advance(5_000);
      suspend(300_000);
      await advance(1_000);
      expect(r.aborted()).toBe(false);
    }
    r.send('queued');
    await advance(limits.progressGapMs - 1);
    expect(r.aborted()).toBe(false);
    await advance(1);
    await r.done;
    expect(r.aborted()).toBe(true);
    expect(r.seen.filter((result) => !result.ok)).toHaveLength(1);
  });

  test('a stop before the first progress waits for the return and the rest of the first limit', async () => {
    const r = reply();
    await advance(50_000);
    suspend(600_000);
    await advance(1_000);
    expect(r.aborted()).toBe(false);
    await advance(limits.firstProgressMs - 51_000 - 1);
    expect(r.aborted()).toBe(false);
    await advance(1);
    await r.done;
    expect(r.aborted()).toBe(true);
  });

  test('while the app keeps running the limits are unchanged', async () => {
    const r = reply();
    await advance(limits.firstProgressMs - 1);
    expect(r.aborted()).toBe(false);
    await advance(1);
    await r.done;
    expect(r.aborted()).toBe(true);
  });
});

describe('the draft and the retry', () => {
  test('a stop alone neither clears the draft nor retries; quiet after the return still does once', async () => {
    const { result, timeline, watched } = run({ silent: true, remote: true, preview: true });
    await advance(60_000);
    const before = [...timeline];
    suspend(600_000);
    await advance(1_000);
    expect(timeline).toEqual(before);
    expect(watched).toHaveLength(1);
    await advance(120_000 - 61_000 - 1);
    expect(timeline).toEqual(before);
    await advance(1);
    expect(await result).toMatchObject({ status: 'result' });
    expect(timeline.slice(before.length, before.length + 2)).toEqual([
      'started:',
      'progress:revised_response',
    ]);
    expect(watched).toHaveLength(2);
  });
});
