import { AppleFoundationModelsProvider, type AppleNativeStreamPacket } from '../src';
import { deferred, FakeNativeBridge, response } from './providerTestSupport';

const request = { messages: [{ role: 'user' as const, content: 'Synthetic.' }] };
const completed: AppleNativeStreamPacket = { type: 'completed', response };
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const snapshot = (text: string): AppleNativeStreamPacket => ({ type: 'snapshot', text });

function run(
  stream: () => AsyncGenerator<AppleNativeStreamPacket>,
  watch = true,
  cloud = false,
  onProgress?: (kind: 'text' | 'reasoning' | 'tool_arguments') => void,
) {
  const bridge = new FakeNativeBridge();
  bridge.stream = stream;
  const provider = new AppleFoundationModelsProvider(
    bridge,
    cloud ? 'private-cloud-compute' : 'on-device',
  );
  const controller = new AbortController();
  const observed: unknown[] = [];
  const result = (async () => {
    for await (const event of provider.stream(request, {
      signal: controller.signal,
      ...(watch ? { watchLookupAnswer: true as const } : {}),
      ...(onProgress ? { onProgress } : {}),
    }))
      observed.push(event);
    return observed;
  })();
  return { result, observed, bridge, controller };
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test.each([
  [true, false, ['fresh', expect.any(Function)]],
  // Both routes supply the one-shot cancellation callback, but only the
  // watched local lookup receives a fresh-session marker.
  [true, true, [undefined, expect.any(Function)]],
  [false, true, [undefined, expect.any(Function)]],
  [false, false, [undefined, expect.any(Function)]],
] as const)(
  'selects the live local handoff only for watched replies (%s, cloud %s)',
  async (watch, cloud, marker) => {
    const stream = jest.fn(async function* () {
      yield completed;
    });
    const { result } = run(stream, watch, cloud);
    await result;
    const args = stream.mock.calls[0] as unknown[];
    expect(args.slice(3)).toEqual(marker);
  },
);

test('watched snapshots stay private and only new nonempty text reports progress', async () => {
  const gate = deferred<void>();
  const onProgress = jest.fn();
  const { result, observed, bridge } = run(
    async function* () {
      yield snapshot('never show this');
      yield snapshot('never show this');
      yield snapshot('');
      yield snapshot('last output');
      await gate.promise;
      yield completed;
    },
    true,
    false,
    onProgress,
  );
  await jest.advanceTimersByTimeAsync(1);
  expect(onProgress.mock.calls).toEqual([['text'], ['text']]);
  expect(observed).toEqual([]);
  gate.resolve();
  expect(await result).toEqual([{ ok: true, value: { type: 'completed', response } }]);
  expect(JSON.stringify(observed)).not.toContain('never show this');
  expect(bridge.cancelled).toEqual([]);
});

test('the adapter has no timer of its own: the shared runtime owns the limits', async () => {
  const { result, observed, bridge, controller } = run(async function* () {
    yield snapshot('');
    await new Promise<void>(() => {});
  });
  await jest.advanceTimersByTimeAsync(600_000);
  expect(observed).toEqual([]);
  expect(bridge.cancelled).toEqual([]);
  expect(jest.getTimerCount()).toBe(0);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(bridge.cancelled).toHaveLength(1);
});

test('Stop interrupts a blocked iterator immediately and cancels just once', async () => {
  const { result, controller, bridge } = run(async function* () {
    yield snapshot('private');
    await new Promise<void>(() => {});
  });
  await jest.advanceTimersByTimeAsync(19_999);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await jest.advanceTimersByTimeAsync(60_000);
  expect(bridge.cancelled).toHaveLength(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('a watched cloud reply is private too, without the local fresh session', async () => {
  const onProgress = jest.fn();
  const { result } = run(
    async function* () {
      yield snapshot('private');
      yield completed;
    },
    true,
    true,
    onProgress,
  );
  expect(await result).toEqual([{ ok: true, value: { type: 'completed', response } }]);
  expect(onProgress).toHaveBeenCalledWith('text');
});

test('an ordinary stream is unchanged', async () => {
  const { result, bridge } = run(
    async function* () {
      yield snapshot('visible');
      await delay(80_000);
      yield completed;
    },
    false,
    false,
  );
  await jest.advanceTimersByTimeAsync(80_001);
  expect((await result)[0]).toMatchObject({
    ok: true,
    value: { type: 'text_delta', text: 'visible' },
  });
  expect(bridge.cancelled).toEqual([]);
});

test('a watched report keeps its session and snapshots, and its limit ends only that request', async () => {
  const bridge = new FakeNativeBridge();
  const stream = jest.fn(async function* () {
    yield snapshot('first');
    yield snapshot('first');
    await new Promise<void>(() => {});
  });
  bridge.stream = stream;
  const provider = new AppleFoundationModelsProvider(bridge, 'on-device');
  const owner = new AbortController();
  const call = new AbortController();
  const onProgress = jest.fn();
  const observed: unknown[] = [];
  const result = (async () => {
    for await (const event of provider.stream(request, {
      signal: owner.signal,
      callSignal: call.signal,
      onProgress,
    }))
      observed.push(event);
  })();
  await jest.advanceTimersByTimeAsync(1);
  expect((stream.mock.calls[0] as unknown[]).slice(3)).toEqual([undefined, expect.any(Function)]);
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(observed).toEqual([{ ok: true, value: { type: 'text_delta', text: 'first' } }]);
  call.abort();
  await result;
  expect(observed.at(-1)).toMatchObject({ ok: false });
  expect(bridge.cancelled).toHaveLength(1);
  expect(owner.signal.aborted).toBe(false);
});

test.each([true, false])(
  'a reply that native already ended with an error is not cancelled again (watched %s)',
  async (watch) => {
    const { result, bridge } = run(async function* () {
      yield snapshot('partial');
      yield { type: 'error', code: 'REFUSED', message: 'Synthetic refusal.' };
    }, watch);
    expect((await result).at(-1)).toMatchObject({ ok: false });
    expect(bridge.cancelled).toEqual([]);
  },
);
