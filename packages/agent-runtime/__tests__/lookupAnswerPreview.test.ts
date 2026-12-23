import { run } from './lookupAnswerFixture';

/** Every selected model shows a watched answer while it is written, and a
 * stopped answer leaves nothing on screen. */
describe.each([
  ['on-device', false],
  ['cloud', true],
] as const)('lookup answer preview with an %s model', (_, remote) => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
  afterEach(() => jest.useRealTimers());

  const shows = (timeline: string[], text: string) =>
    timeline.filter((entry) => entry.includes(text));
  /** What stays on screen: entries after the last clear (`started`). */
  const afterLastClear = (timeline: string[]) =>
    timeline.slice(timeline.lastIndexOf('started:') + 1);

  test('the preview clears the stopped answer before the retry', async () => {
    const { result, timeline, answers, signals } = run({
      silent: true,
      remote,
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
      remote,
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
});
