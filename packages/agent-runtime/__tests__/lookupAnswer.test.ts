import { run } from './lookupAnswerFixture';

const tenMinutes = 600_000;

beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
afterEach(() => jest.useRealTimers());

const kinds = [
  ['an answer', { lookup: true }],
  ['an unmarked answer', { lookup: false }],
  ['a report', { report: true }],
] as const;
const cases = kinds.flatMap(([kind, settings]) =>
  [false, true].flatMap((remote) =>
    [undefined, 'Partial'].map((partial) => ({ kind, settings, remote, partial })),
  ),
);

test.each(cases)(
  '$kind that is silent for ten minutes completes, remote=$remote after=$partial',
  async ({ settings, remote, partial }) => {
    const { result, asked, search } = run({ ...settings, remote, partial, silentMs: tenMinutes });
    await jest.advanceTimersByTimeAsync(tenMinutes);
    expect(await result).toMatchObject({
      status: 'result',
      checkpoint: { modelCalls: 2, toolCalls: 1 },
    });
    // Neither cancelled nor asked again.
    expect(asked).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(1);
  },
);

test.each(cases)(
  'Stop ends $kind at once, remote=$remote after=$partial',
  async ({ settings, remote, partial }) => {
    const { result, asked, control } = run({
      ...settings,
      remote,
      partial,
      silentMs: tenMinutes,
    });
    await jest.advanceTimersByTimeAsync(tenMinutes - 1);
    control.abort();
    expect(await result).toMatchObject({ status: 'cancelled' });
    await jest.advanceTimersByTimeAsync(tenMinutes);
    expect(asked).toHaveLength(1);
  },
);

test.each(
  (
    [
      'context_limit',
      'safety_refusal',
      'rate_limited',
      'provider_unavailable',
      'internal_error',
    ] as const
  ).flatMap((code) => kinds.map(([kind, settings]) => ({ code, kind, settings }))),
)('a real $code failure still ends $kind', async ({ code, settings }) => {
  const { result, asked } = run({ ...settings, code });
  expect(await result).toMatchObject({ status: 'unavailable', providerErrorCode: code });
  expect(asked).toHaveLength(1);
});

test('records that change during the wait are refused', async () => {
  const { result, asked } = run({ stale: true, silentMs: tenMinutes });
  await jest.advanceTimersByTimeAsync(tenMinutes);
  expect(await result).toMatchObject({ status: 'stale_evidence' });
  expect(asked).toHaveLength(1);
});

test.each([false, true])(
  'unfinished text stays private and nothing shown changes during the wait, remote=%s',
  async (remote) => {
    const { result, timeline } = run({
      remote,
      preview: true,
      partial: 'Partial answer',
      silentMs: tenMinutes,
    });
    await jest.advanceTimersByTimeAsync(1);
    const shown = [...timeline];
    expect(shown).toContain('started:');
    await jest.advanceTimersByTimeAsync(tenMinutes - 2);
    expect(timeline).toEqual(shown);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ status: 'result' });
    expect(timeline.join()).not.toContain('Partial answer');
  },
);
