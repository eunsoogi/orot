import { AppleFoundationModelsProvider, type AppleNativeStreamPacket } from '../src';
import { FakeNativeBridge, response } from './providerTestSupport';

const request = { messages: [{ role: 'user' as const, content: 'Synthetic.' }] };
const completed: AppleNativeStreamPacket = { type: 'completed', response };
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const snapshot = (text: string): AppleNativeStreamPacket => ({ type: 'snapshot', text });

function run(
  stream: () => AsyncGenerator<AppleNativeStreamPacket>,
  lookupAnswer = true,
  cloud = false,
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
      ...(lookupAnswer ? { lookupAnswer: true as const } : {}),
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
  // answer after a local lookup receives a fresh-session marker.
  [true, true, [undefined, expect.any(Function)]],
  [false, true, [undefined, expect.any(Function)]],
  [false, false, [undefined, expect.any(Function)]],
] as const)(
  'selects the live local handoff only for the answer after a lookup (%s, cloud %s)',
  async (lookupAnswer, cloud, marker) => {
    const stream = jest.fn(async function* () {
      yield completed;
    });
    const { result } = run(stream, lookupAnswer, cloud);
    await result;
    const args = stream.mock.calls[0] as unknown[];
    expect(args.slice(3)).toEqual(marker);
  },
);

test.each([false, true])(
  'ten silent minutes do not end a private answer (cloud %s)',
  async (cloud) => {
    const { result, observed, bridge } = run(
      async function* () {
        yield snapshot('never show this');
        await delay(600_000);
        yield completed;
      },
      true,
      cloud,
    );
    await jest.advanceTimersByTimeAsync(599_999);
    expect(observed).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toEqual([{ ok: true, value: { type: 'completed', response } }]);
    expect(bridge.cancelled).toEqual([]);
  },
);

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

test.each([true, false])(
  'a reply that native already ended with an error is not cancelled again (after a lookup %s)',
  async (lookupAnswer) => {
    const { result, bridge } = run(async function* () {
      yield snapshot('partial');
      yield { type: 'error', code: 'REFUSED', message: 'Synthetic refusal.' };
    }, lookupAnswer);
    expect((await result).at(-1)).toMatchObject({ ok: false });
    expect(bridge.cancelled).toEqual([]);
  },
);
