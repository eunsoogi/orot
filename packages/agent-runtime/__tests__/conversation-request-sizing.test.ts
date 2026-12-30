import type { LanguageModelRequest } from '@orot/model-runtime';
import { planConversationRequestSize } from '../src/multiAgent/conversationRequestSizing';

import { fixture, planFixture } from './conversationRequestSizingFixture';

test.each([false, true])(
  'a fitting original is identical and nothing else is measured (history %s)',
  async (history) => {
    const f = fixture(false, history);
    const p = planFixture(f, new Map([[f.original, history ? 6900 : 6578]]), 8192, false, history);
    expect(await p.plan()).toEqual({ kind: 'unchanged', request: f.original });
    expect(p.counter).toHaveBeenCalledTimes(1);
    expect(p.compact).not.toHaveBeenCalled();
    expect(p.closed).not.toHaveBeenCalled();
  },
);

test('only an arithmetically possible compaction is prepared and the measured result preserves the latest four and whole evidence', async () => {
  const f = fixture(true, true);
  const p = planFixture(
    f,
    new Map([
      [f.original, 7300],
      [f.minimum, 6400],
      [f.compacted, 6800],
    ]),
    8192,
    true,
    true,
  );
  const result = await p.plan();
  expect(result).toEqual({ kind: 'compacted', request: f.compacted });
  expect(result.request.messages.slice(-7)).toEqual([
    ...f.earlier.slice(-4),
    f.original.messages.at(-3),
    ...f.pairs,
  ]);
  expect(p.compact).toHaveBeenCalledTimes(1);
  expect(p.closed).not.toHaveBeenCalled();
});

test.each([false, true])(
  'when the read cannot fit with the whole noncompactable tail, close declarations only (history %s)',
  async (history) => {
    const f = fixture(true, history);
    const p = planFixture(
      f,
      new Map([
        [f.original, history ? 8493 : 8041],
        [f.minimum, 7980],
      ]),
      8192,
      true,
      history,
    );
    const result = await p.plan();
    expect(result.kind).toBe('final');
    expect(result.request.responseFormat).toBe(f.original.responseFormat);
    expect(result.request.maxOutputTokens).toBe(f.original.maxOutputTokens);
    expect(result.request.tools).toBeUndefined();
    expect(result.request.toolChoice).toBeUndefined();
    expect(result.request.messages.slice(0, f.original.messages.length)).toEqual(
      f.original.messages,
    );
    expect(p.compact).not.toHaveBeenCalled();
    expect(p.closed).toHaveBeenCalledTimes(1);
    expect(f.original.tools).toHaveLength(1);
  },
);

test('an unsuccessful compact candidate does not replace the original history on the final request', async () => {
  const f = fixture(true, true);
  const p = planFixture(
    f,
    new Map([
      [f.original, 8493],
      [f.minimum, 6400],
      [f.compacted, 7100],
    ]),
    8192,
    true,
    true,
  );
  const result = await p.plan();
  expect(result.kind).toBe('final');
  expect(result.request.messages.slice(0, f.original.messages.length)).toEqual(f.original.messages);
  expect(p.compact).toHaveBeenCalledTimes(1);
});

test.each([undefined, 131072])(
  'unknown or a large selected window retains an identical request (%s)',
  async (window) => {
    const f = fixture(true, true);
    const p = planFixture(f, new Map([[f.original, 8493]]), window, true, true);
    expect((await p.plan()).request).toBe(f.original);
    expect(p.counter).toHaveBeenCalledTimes(window === undefined ? 0 : 1);
    expect(p.compact).not.toHaveBeenCalled();
    expect(p.closed).not.toHaveBeenCalled();
  },
);

test('an oversized first request is sent unchanged and the output reserve never changes the requested output', async () => {
  const f = fixture(false, false);
  const original = { ...f.original, maxOutputTokens: 20_000 };
  const result = await planConversationRequestSize({
    request: original,
    window: 8192,
    count: async () => 9900,
  });
  expect(result.request).toBe(original);
});

test('a missing count does not pretend to know that a model has overflowed', async () => {
  const f = fixture(true, true);
  const p = planFixture(f, new Map(), 8192, true, true);
  expect((await p.plan()).request).toBe(f.original);
  expect(p.compact).not.toHaveBeenCalled();
  expect(p.closed).not.toHaveBeenCalled();
});

test.each([-1, NaN, Infinity, 4.5])(
  'an invalid count %s is not a capacity proof',
  async (value) => {
    const f = fixture(true, true);
    const finalAnswer = jest.fn(() => f.final);
    const result = await planConversationRequestSize({
      request: f.original,
      window: 8192,
      count: async () => value,
      finalAnswer,
    });
    expect(result.request).toBe(f.original);
    expect(finalAnswer).not.toHaveBeenCalled();
  },
);

test('a failed counter keeps the original wire unchanged', async () => {
  const f = fixture(true, true);
  const finalAnswer = jest.fn(() => f.final);
  const result = await planConversationRequestSize({
    request: f.original,
    window: 8192,
    count: async () => {
      throw Error('counter unavailable');
    },
    finalAnswer,
  });
  expect(result.request).toBe(f.original);
  expect(finalAnswer).not.toHaveBeenCalled();
});

test('ordinary summary unavailability closes the read; a real owner failure stays terminal', async () => {
  const f = fixture(true, true);
  const count = async (request: LanguageModelRequest) => (request === f.original ? 8500 : 6400);
  const finalAnswer = jest.fn(() => f.final);
  const options = { request: f.original, window: 8192, count, finalAnswer };
  expect(
    (
      await planConversationRequestSize({
        ...options,
        compaction: { minimum: async () => f.minimum, prepare: async () => undefined },
      })
    ).kind,
  ).toBe('final');
  const ownerLost = Error('original history owner changed');
  await expect(
    planConversationRequestSize({
      ...options,
      compaction: {
        minimum: async () => f.minimum,
        prepare: async () => {
          throw ownerLost;
        },
      },
    }),
  ).rejects.toBe(ownerLost);
  expect(finalAnswer).toHaveBeenCalledTimes(1);
});

test.each([
  ['a summary that fits', 6500, 'compacted'],
  ['no fitting summary', 7100, 'unchanged'],
] as const)(
  'history beyond the share declared for it is compacted in a fitting request: %s',
  async (_, compacted, kind) => {
    const f = fixture(true, true);
    const withinTurnRoom = jest.fn(async () => false);
    const closed = jest.fn(() => f.final);
    const prepare = jest.fn(async () => f.compacted);
    const counts = new Map([
      [f.original, 6900],
      [f.minimum, 6000],
      [f.compacted, compacted],
    ]);
    const result = await planConversationRequestSize({
      request: f.original,
      window: 8192,
      count: async (request) => counts.get(request),
      compaction: { withinTurnRoom, minimum: async () => f.minimum, prepare },
      finalAnswer: closed,
    });
    expect(result.kind).toBe(kind);
    expect(result.request).toBe(kind === 'compacted' ? f.compacted : f.original);
    expect(prepare).toHaveBeenCalledWith(912);
    // The request itself fits, so its tools are never closed for size.
    expect(closed).not.toHaveBeenCalled();
  },
);

test.each([true, undefined])('history inside its share is sent whole (%s)', async (within) => {
  const f = fixture(false, true);
  const prepare = jest.fn(async () => f.compacted);
  const result = await planConversationRequestSize({
    request: f.original,
    window: 8192,
    count: async () => 6900,
    compaction: {
      withinTurnRoom: async () => within,
      minimum: async () => f.minimum,
      prepare,
    },
  });
  expect(result).toEqual({ kind: 'unchanged', request: f.original });
  expect(prepare).not.toHaveBeenCalled();
});
