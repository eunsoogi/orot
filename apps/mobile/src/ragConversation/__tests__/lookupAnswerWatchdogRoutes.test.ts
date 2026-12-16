import { apiKey, type ApiKeyRoute } from '../testSupport/lookupAnswerRoutes';
import { invoke, remote, routes } from '../testSupport/lookupAnswerRouteTable';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe.each(routes)('%s', (_name, create, limits) => {
  test('declares its limits', () => {
    expect(create().provider.capabilities.lookupAnswerWatchdog).toEqual(limits);
  });

  test('a reply that never starts is cancelled at the first limit; keep-alives do not count and a late reply is ignored', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await jest.advanceTimersByTimeAsync(0);
    expect(route.started()).toBe(1);
    for (let at = 0; at < limits.firstProgressMs - 1; at += 10_000) {
      route.keepAlive();
      await jest.advanceTimersByTimeAsync(
        Math.min(10_000, limits.firstProgressMs - 1 - at),
      );
    }
    expect(route.cancelled()).toBe(0);
    expect(outcome).toEqual({});
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome.code).toBe('response_stalled');
    expect(route.cancelled()).toBe(1);
    route.late();
    await jest.advanceTimersByTimeAsync(1);
    expect(outcome.value).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('silence after progress is cancelled at the gap limit', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await jest.advanceTimersByTimeAsync(1_000);
    route.progress(route.kinds[0]!);
    await jest.advanceTimersByTimeAsync(limits.progressGapMs - 1);
    expect(route.cancelled()).toBe(0);
    expect(outcome).toEqual({});
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome.code).toBe('response_stalled');
    expect(route.cancelled()).toBe(1);
  });

  test('slow but steady progress of every declared kind is never cancelled', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs - 1);
    let step = 0;
    // Longer than both limits together, one event just before each gap ends.
    while (step * (limits.progressGapMs - 1) < limits.firstProgressMs * 2) {
      route.progress(route.kinds[step % route.kinds.length]!);
      step += 1;
      await jest.advanceTimersByTimeAsync(limits.progressGapMs - 1);
    }
    route.complete('final');
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome).toEqual({ value: expect.stringContaining('final') });
    expect(route.cancelled()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('Stop during the wait cancels the request without a stall', async () => {
    const route = create();
    const control = new AbortController();
    const { outcome, done } = invoke(route, control.signal);
    await jest.advanceTimersByTimeAsync(5_000);
    control.abort();
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs);
    await done;
    expect(outcome.code).not.toBe('response_stalled');
    expect(outcome.value).toBeUndefined();
    expect(route.cancelled()).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

/** The native URLSession stream of Claude and Gemini has its own idle and total
 * limits. A watched reply asks the transport to defer to the watchdog, and a
 * transport timeout on it is the same stall the runtime retries once. */
describe.each([
  ['Claude', 'anthropic-api'],
  ['Gemini', 'gemini-api'],
] as const)('%s native transport', (_name, id) => {
  test('a watched reply asks the native stream to defer its limits; an ordinary one does not', async () => {
    const flags: boolean[] = [];
    for (const [watch, text] of [
      [true, 'watched'],
      [false, 'ordinary'],
    ] as const) {
      const route: ApiKeyRoute = apiKey(id);
      const { outcome, done } = invoke(route, undefined, watch);
      await jest.advanceTimersByTimeAsync(0);
      route.complete(text);
      await done;
      expect(outcome.value).toContain(text);
      flags.push(...route.watchedFlags());
    }
    expect(flags).toEqual([true, false]);
  });

  test('a native timeout on a watched reply, with no byte or after a keep-alive, is response_stalled', async () => {
    for (const keepAlive of [false, true]) {
      const route = apiKey(id);
      const { outcome, done } = invoke(route);
      await jest.advanceTimersByTimeAsync(0);
      if (keepAlive) route.keepAlive();
      route.transportStall();
      await jest.advanceTimersByTimeAsync(0);
      await done;
      expect(outcome.code).toBe('response_stalled');
      expect(outcome.value).toBeUndefined();
      route.late();
      await jest.advanceTimersByTimeAsync(1);
      expect(outcome.value).toBeUndefined();
      expect(jest.getTimerCount()).toBe(0);
    }
  });

  test('slow but steady output past the former 300 s transport total completes on a watched reply', async () => {
    const route = apiKey(id);
    const { outcome, done } = invoke(route);
    await jest.advanceTimersByTimeAsync(0);
    for (let at = 0; at < 600_000; at += remote.progressGapMs - 1) {
      route.progress('text');
      await jest.advanceTimersByTimeAsync(remote.progressGapMs - 1);
    }
    route.complete('final');
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome).toEqual({ value: expect.stringContaining('final') });
    expect(route.watchedFlags()).toEqual([true]);
    expect(route.cancelled()).toBe(0);
  });
});
