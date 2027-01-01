import type { OutboundProcessingRequest, ConsentDecision } from '../src';
import { providerSuccess } from '@orot/model-runtime';
import { generateContextualInitialReply } from '../src/multiAgent/contextualInitialReply';
import { standardSearchFixture } from './multiAgent-standard-search-fixtures';

function fixture() {
  const run = standardSearchFixture(true);
  const controller = new AbortController();
  const authorize = jest.fn(
    async (_request: OutboundProcessingRequest): Promise<ConsentDecision> => 'authorized',
  );
  run.provider.generate
    .mockResolvedValueOnce(
      providerSuccess({
        text: '요청하신 흐름을 살펴볼게요.',
        toolCalls: [],
        finishReason: 'complete',
      }),
    )
    .mockResolvedValueOnce(
      providerSuccess({ text: 'ALLOW', toolCalls: [], finishReason: 'complete' }),
    );
  return {
    run,
    controller,
    authorize,
    input: {
      provider: run.provider,
      execution: run.options.execution,
      consent: { authorize },
      request: '합성 요청의 흐름을 설명해 줘',
      signal: controller.signal,
      validate: (text: string) => text,
    },
  };
}

test('reviews model-authored contextual text with exact consent and no evidence or tools', async () => {
  const f = fixture();
  expect(await generateContextualInitialReply(f.input)).toBe('요청하신 흐름을 살펴볼게요.');
  expect(f.run.provider.generate).toHaveBeenCalledTimes(2);
  expect(f.authorize).toHaveBeenCalledTimes(2);
  const first = f.run.provider.generate.mock.calls[0]![0];
  expect(first.messages[1]?.content).toBe(f.input.request);
  expect(first.tools).toBeUndefined();
  expect(f.authorize.mock.calls[0]![0].payload).toEqual(first);
  expect(f.run.search).not.toHaveBeenCalled();
});

test('only the review declares its closed replies, outside the request', async () => {
  const f = fixture();
  await generateContextualInitialReply(f.input);
  const [opening, review] = f.run.provider.generate.mock.calls;
  expect(opening![1]).not.toHaveProperty('expectedReplies');
  expect(review![1]).toMatchObject({ expectedReplies: ['ALLOW', 'DENY'] });
  expect(JSON.stringify(review![0])).not.toContain('expectedReplies');
});

test('a denied preview has no provider effect and does not throw', async () => {
  const f = fixture();
  f.authorize.mockResolvedValue('renewal_required');
  expect(await generateContextualInitialReply(f.input)).toBeUndefined();
  expect(f.run.provider.generate).not.toHaveBeenCalled();
});

test('local rejection does not spend a reviewer call', async () => {
  const f = fixture();
  expect(
    await generateContextualInitialReply({ ...f.input, validate: () => undefined }),
  ).toBeUndefined();
  expect(f.run.provider.generate).toHaveBeenCalledTimes(1);
});

test('Stop rejects a late provider result without reviewer or output', async () => {
  const f = fixture();
  f.run.provider.generate.mockReset().mockImplementation(async () => {
    f.controller.abort();
    return providerSuccess({ text: 'late', toolCalls: [], finishReason: 'complete' });
  });
  expect(await generateContextualInitialReply(f.input)).toBeUndefined();
  expect(f.run.provider.generate).toHaveBeenCalledTimes(1);
});

test('deadline releases the final task even when the provider ignores abort', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    f.run.provider.generate.mockReset().mockImplementation(() => new Promise(() => {}));
    const pending = generateContextualInitialReply(f.input);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeUndefined();
    expect(f.run.provider.generate).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['authorized', 'renewal_required'] as const)(
  'pending consent has no deadline and late %s retains its exact decision',
  async (decision) => {
    jest.useFakeTimers();
    try {
      const f = fixture();
      let resolve!: (value: ConsentDecision) => void;
      f.authorize.mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
      const pending = generateContextualInitialReply(f.input);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(f.authorize).toHaveBeenCalledTimes(1);
      expect(f.authorize.mock.calls[0]![0].signal.aborted).toBe(false);
      expect(f.run.provider.generate).not.toHaveBeenCalled();
      resolve(decision);
      expect(await pending).toBe(
        decision === 'authorized' ? '요청하신 흐름을 살펴볼게요.' : undefined,
      );
      expect(f.run.provider.generate).toHaveBeenCalledTimes(decision === 'authorized' ? 2 : 0);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  },
);

test('Stop during consent rejects late approval and does not revive the processing timer', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    let resolve!: (value: ConsentDecision) => void;
    f.authorize.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = generateContextualInitialReply(f.input);
    await jest.advanceTimersByTimeAsync(60_000);
    f.controller.abort();
    expect(await pending).toBeUndefined();
    resolve('authorized');
    await jest.advanceTimersByTimeAsync(20_000);
    expect(f.run.provider.generate).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('a slow reviewer still has only the processing budget left after consent', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    f.run.provider.generate
      .mockReset()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve(
                  providerSuccess({
                    text: '처리할 요청을 살펴볼게요.',
                    toolCalls: [],
                    finishReason: 'complete',
                  }),
                ),
              6_000,
            ),
          ),
      )
      .mockImplementationOnce(() => new Promise(() => {}));
    f.authorize
      .mockImplementationOnce(async () => 'authorized')
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve('authorized'), 60_000)),
      );
    const pending = generateContextualInitialReply(f.input);
    await jest.advanceTimersByTimeAsync(69_999);
    expect(f.run.provider.generate).toHaveBeenCalledTimes(2);
    expect(f.authorize.mock.calls[1]![0].signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await pending).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('a target changed during consent prevents even preview provider dispatch', async () => {
  const f = fixture();
  let current = true;
  f.authorize.mockImplementation(async () => {
    current = false;
    return 'authorized';
  });
  expect(
    await generateContextualInitialReply({ ...f.input, isCurrent: async () => current }),
  ).toBeUndefined();
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.run.provider.generate).not.toHaveBeenCalled();
});

test('a stalled target fence remains bounded by the preview deadline', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture();
    const pending = generateContextualInitialReply({
      ...f.input,
      isCurrent: () => new Promise(() => {}),
    });
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeUndefined();
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.run.provider.generate).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
