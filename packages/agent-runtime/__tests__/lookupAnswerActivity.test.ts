import { providerSuccess } from '@orot/model-runtime';
import {
  LOOKUP_ANSWER_RESUME_GRACE_MS,
  watchLookupAnswerStream,
} from '../src/langchain/lookupAnswerWatchdog';
import { fakeActivity } from './lookupAnswerActivityFixture';
import { run } from './lookupAnswerFixture';

const limits = { firstProgressMs: 120_000, progressGapMs: 30_000 };

/** A reply that never answers until the test pushes one event. */
function hanging() {
  let push: ((text: string) => void) | undefined;
  const opened: AbortSignal[] = [];
  const open = (signal: AbortSignal) => {
    opened.push(signal);
    return (async function* () {
      const text = await new Promise<string>((resolve) => (push = resolve));
      yield providerSuccess({ type: 'text_delta', text });
      yield providerSuccess({
        type: 'completed',
        response: { text, toolCalls: [], finishReason: 'complete' as const },
      });
    })();
  };
  return { open, opened, push: (text: string) => push?.(text) };
}

async function drain(source: AsyncIterable<unknown>) {
  const seen: unknown[] = [];
  for await (const result of source) seen.push(result);
  return seen;
}

describe('the limits count only active time', () => {
  let activity: ReturnType<typeof fakeActivity>;
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    activity = fakeActivity();
  });
  afterEach(() => {
    activity.restore();
    jest.useRealTimers();
  });

  test('a reply that starts while the app is away waits for the return', async () => {
    activity.set(false);
    const reply = hanging();
    const seen = drain(watchLookupAnswerStream(reply.open, limits));
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs * 5);
    expect(reply.opened[0]?.aborted).toBe(false);
    activity.set(true);
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs - 1);
    expect(reply.opened[0]?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await seen).toEqual([expect.objectContaining({ ok: false })]);
    expect(activity.listeners()).toBe(0);
  });

  test('a return just before the limit gets the grace for queued events', async () => {
    const reply = hanging();
    const seen = drain(watchLookupAnswerStream(reply.open, limits));
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs - 10);
    activity.set(false);
    await jest.advanceTimersByTimeAsync(600_000);
    activity.set(true);
    await jest.advanceTimersByTimeAsync(LOOKUP_ANSWER_RESUME_GRACE_MS - 1);
    reply.push('queued');
    expect(await seen).toHaveLength(2);
    expect(reply.opened[0]?.aborted).toBe(false);
  });

  test('an overdue timer after a suspension without an app-state event is a return, not silence', async () => {
    const reply = hanging();
    const seen = drain(watchLookupAnswerStream(reply.open, limits));
    await jest.advanceTimersByTimeAsync(limits.firstProgressMs - 10);
    // JavaScript was suspended: the clock moved but no timer ran and no event came.
    jest.setSystemTime(Date.now() + 600_000);
    await jest.advanceTimersByTimeAsync(10);
    expect(reply.opened[0]?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(LOOKUP_ANSWER_RESUME_GRACE_MS - 1);
    expect(reply.opened[0]?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(reply.opened[0]?.aborted).toBe(true);
    expect(await seen).toEqual([expect.objectContaining({ ok: false })]);
  });
});

describe('the draft and the retry follow active time only', () => {
  let activity: ReturnType<typeof fakeActivity>;
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    activity = fakeActivity();
  });
  afterEach(() => {
    activity.restore();
    jest.useRealTimers();
  });

  test('time away alone neither clears the draft nor retries', async () => {
    const { result, timeline, watched, control } = run({
      silent: true,
      remote: true,
      preview: true,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    const before = [...timeline];
    activity.set(false);
    await jest.advanceTimersByTimeAsync(600_000);
    activity.set(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(timeline).toEqual(before);
    expect(watched).toHaveLength(1);
    control.abort();
    expect(await result).toMatchObject({ status: 'cancelled' });
  });

  test('with no progress after the return, the rest of the limit clears the draft and retries once', async () => {
    const { result, timeline, watched } = run({ silent: true, remote: true, preview: true });
    await jest.advanceTimersByTimeAsync(60_000);
    activity.set(false);
    await jest.advanceTimersByTimeAsync(600_000);
    activity.set(true);
    const returned = timeline.length;
    await jest.advanceTimersByTimeAsync(59_999);
    expect(timeline.length).toBe(returned);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ status: 'result' });
    expect(timeline.slice(returned, returned + 2)).toEqual([
      'started:',
      'progress:revised_response',
    ]);
    expect(watched).toHaveLength(2);
  });
});
