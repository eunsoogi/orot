import { AppleFoundationModelsProvider, type AppleNativeStreamPacket } from '../src';
import { deferred, FakeNativeBridge, response } from './providerTestSupport';

const request = { messages: [{ role: 'user' as const, content: 'Synthetic.' }] };
const completed: AppleNativeStreamPacket = { type: 'completed', response };
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const snapshot = (text: string): AppleNativeStreamPacket => ({ type: 'snapshot', text });

function run(stream: () => AsyncGenerator<AppleNativeStreamPacket>, watch = true, cloud = false) {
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

test('non-empty changes reset 20 seconds, duplicates and late completions do not', async () => {
  const gate = deferred<void>();
  const { result, observed, bridge } = run(async function* () {
    yield snapshot('never show this');
    await delay(13_000);
    yield snapshot('last output');
    await delay(15_000);
    yield snapshot('last output');
    yield snapshot('');
    await gate.promise;
    yield completed;
  });
  await jest.advanceTimersByTimeAsync(32_999);
  expect(observed).toEqual([]);
  expect(bridge.cancelled).toEqual([]);
  await jest.advanceTimersByTimeAsync(1);
  expect(await result).toMatchObject([{ ok: false, error: { code: 'response_stalled' } }]);
  expect(bridge.cancelled).toHaveLength(1);
  gate.resolve();
  await jest.advanceTimersByTimeAsync(1);
  expect(observed).toHaveLength(1);
  expect(JSON.stringify(observed)).not.toContain('never show this');
  expect(jest.getTimerCount()).toBe(0);
});

test('separate first-output limit allows a cold model but bounds a silent first request', async () => {
  const { result, bridge } = run(async function* () {
    yield snapshot('');
    await new Promise<void>(() => {});
  });
  await jest.advanceTimersByTimeAsync(149_999);
  expect(bridge.cancelled).toEqual([]);
  await jest.advanceTimersByTimeAsync(1);
  expect(await result).toMatchObject([{ ok: false, error: { code: 'response_stalled' } }]);
  expect(bridge.cancelled).toHaveLength(1);
});

test('continuous progress can exceed both limits and the final response is the only output', async () => {
  const { result, bridge } = run(async function* () {
    await delay(120_000);
    for (const text of ['one', 'two', 'three', 'four']) {
      yield snapshot(text);
      await delay(19_999);
    }
    yield completed;
  });
  await jest.advanceTimersByTimeAsync(200_000);
  expect(await result).toEqual([{ ok: true, value: { type: 'completed', response } }]);
  expect(bridge.cancelled).toEqual([]);
  expect(jest.getTimerCount()).toBe(0);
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

test.each([
  [false, false],
  [true, true],
])('ordinary and cloud streams are unchanged (watch=%s, cloud=%s)', async (watch, cloud) => {
  const { result, bridge } = run(
    async function* () {
      yield snapshot('visible');
      await delay(80_000);
      yield completed;
    },
    watch,
    cloud,
  );
  await jest.advanceTimersByTimeAsync(80_001);
  expect((await result)[0]).toMatchObject({
    ok: true,
    value: { type: 'text_delta', text: 'visible' },
  });
  expect(bridge.cancelled).toEqual([]);
});
