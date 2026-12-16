import { invokeProductionRequest } from '@orot/agent-runtime';
import type { LookupAnswerWatchdog } from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import {
  apiKey,
  type ApiKeyRoute,
  chatGPT,
  request,
  type Route,
} from '../testSupport/lookupAnswerRoutes';

/** Native snapshots through a queue the test controls. */
function apple(route: 'on-device' | 'private-cloud-compute'): Route {
  const native = new FakeNativeBridge();
  const queues: { push(packet: AppleNativeStreamPacket): void }[] = [];
  native.stream = () => {
    const pending: AppleNativeStreamPacket[] = [];
    let wake: (() => void) | undefined;
    queues.push({
      push(packet) {
        pending.push(packet);
        wake?.();
      },
    });
    return (async function* () {
      while (true) {
        const packet = pending.shift();
        if (packet) {
          yield packet;
          if (packet.type !== 'snapshot') return;
          continue;
        }
        await new Promise<void>(resolve => {
          wake = resolve;
        });
      }
    })();
  };
  let text = '';
  const finish = (answer: string) => ({
    type: 'completed' as const,
    response: {
      text: answer,
      toolCalls: [],
      finishReason: 'complete' as const,
    },
  });
  return {
    provider: new AppleFoundationModelsProvider(native, route),
    kinds: ['text'],
    started: () => queues.length,
    cancelled: () => native.cancelled.length,
    progress() {
      text += '.';
      queues.at(-1)!.push({ type: 'snapshot', text });
    },
    // The SDK can repeat an unchanged snapshot. That is not new output.
    keepAlive: () => queues.at(-1)!.push({ type: 'snapshot', text }),
    complete: answer => queues.at(-1)!.push(finish(answer)),
    late: () => queues[0]!.push(finish('late')),
  };
}

const remote = { firstProgressMs: 120_000, progressGapMs: 30_000 };
const routes: readonly [string, () => Route, LookupAnswerWatchdog][] = [
  ['ChatGPT', chatGPT, remote],
  ['Claude', () => apiKey('anthropic-api'), remote],
  ['Gemini', () => apiKey('gemini-api'), remote],
  [
    'Apple Intelligence',
    () => apple('on-device'),
    { firstProgressMs: 150_000, progressGapMs: 20_000 },
  ],
  ['Private Cloud Compute', () => apple('private-cloud-compute'), remote],
];

function invoke(
  route: Route,
  signal = new AbortController().signal,
  watch = true,
) {
  const outcome: { value?: string; code?: string; error?: unknown } = {};
  const done = invokeProductionRequest(
    route.provider,
    request,
    signal,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    watch || undefined,
  ).then(
    response => {
      outcome.value = response.text;
    },
    (error: { code?: string }) => {
      outcome.code = error?.code;
      outcome.error = error;
    },
  );
  return { outcome, done };
}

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
