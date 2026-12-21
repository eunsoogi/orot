import { run } from './lookupAnswerFixture';

/** A watched answer keeps the preview its route had before the shared limits,
 * and a stopped answer leaves nothing on screen. */
describe('lookup answer preview', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
  afterEach(() => jest.useRealTimers());

  const shows = (timeline: string[], text: string) =>
    timeline.filter((entry) => entry.includes(text));
  /** What stays on screen: entries after the last clear (`started`). */
  const afterLastClear = (timeline: string[]) =>
    timeline.slice(timeline.lastIndexOf('started:') + 1);

  test('a remote route keeps its preview and clears the stopped answer before the retry', async () => {
    const { result, timeline, answers, signals } = run({
      silent: true,
      remote: true,
      preview: true,
      partial: 'Partial answer',
    });
    await jest.advanceTimersByTimeAsync(29_999);
    const beforeStop = timeline.length;
    await jest.advanceTimersByTimeAsync(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(await result).toMatchObject({ status: 'result' });
    // The clear is the first thing the caller sees after the stop, then the retry starts.
    expect(timeline.slice(beforeStop, beforeStop + 2)).toEqual([
      'started:',
      'progress:revised_response',
    ]);
    expect(shows(afterLastClear(timeline), 'Partial answer')).toEqual([]);
    // The retry streams through the same display observer as an unwatched answer.
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatch(/\S/);
    expect(shows(afterLastClear(timeline), answers[0]!).length).toBeGreaterThan(0);
  });

  test('a second stop also leaves nothing for the Retry state', async () => {
    const { result, timeline } = run({
      silent: true,
      remote: true,
      preview: true,
      partial: 'Partial answer',
      codes: ['response_stalled', 'response_stalled'],
    });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(await result).toMatchObject({
      status: 'unavailable',
      providerErrorCode: 'response_stalled',
    });
    expect(timeline.at(-1)).toBe('started:');
    expect(shows(timeline, 'Partial answer')).toEqual([]);
  });

  test('an on-device answer stays private until validated, as before', async () => {
    const { result, timeline, answers } = run({
      silent: true,
      preview: true,
      partial: 'Partial answer',
    });
    await jest.advanceTimersByTimeAsync(30_000);
    expect(await result).toMatchObject({ status: 'result' });
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatch(/\S/);
    expect(shows(timeline, 'Partial answer')).toEqual([]);
    expect(shows(timeline, answers[0]!)).toEqual([]);
  });
});
