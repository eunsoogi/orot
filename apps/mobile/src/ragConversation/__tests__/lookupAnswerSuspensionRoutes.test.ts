import { invoke, routes } from '../testSupport/lookupAnswerRouteTable';

/** A suspended app: the wall clock moves while no timer or event runs. Time the
 * app could not run never counts as silence on any route. */
const suspend = (ms: number) => jest.setSystemTime(Date.now() + ms);
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe.each(routes)('%s', (_name, create, limits) => {
  test('stopped past every limit, a queued delta after the return keeps the shown reply', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await advance(1_000);
    route.progress(route.kinds[0]!);
    await advance(5_000);
    suspend(limits.firstProgressMs * 5);
    await advance(1_000);
    route.progress(route.kinds[0]!);
    await advance(limits.progressGapMs - 1);
    expect(route.cancelled()).toBe(0);
    route.complete('final');
    await advance(1);
    await done;
    expect(outcome).toEqual({ value: expect.stringContaining('final') });
    expect(route.started()).toBe(1);
    expect(route.cancelled()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('quiet after the return, the rest of the gap stops it exactly once', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await advance(1_000);
    route.progress(route.kinds[0]!);
    await advance(5_000);
    suspend(limits.firstProgressMs * 5);
    // Five seconds counted, then one planned share for the late step.
    await advance(1_000);
    await advance(limits.progressGapMs - 6_000 - 1);
    expect(route.cancelled()).toBe(0);
    expect(outcome).toEqual({});
    await advance(1);
    await done;
    expect(outcome.code).toBe('response_stalled');
    expect(route.cancelled()).toBe(1);
    expect(route.started()).toBe(1);
  });

  test('several stops in one reply each count only their planned share', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await advance(1_000);
    route.progress(route.kinds[0]!);
    for (let index = 0; index < 3; index += 1) {
      await advance(2_000);
      suspend(limits.firstProgressMs * 2);
      await advance(1_000);
      route.progress(route.kinds[0]!);
    }
    await advance(limits.progressGapMs - 1);
    expect(route.cancelled()).toBe(0);
    route.complete('final');
    await advance(1);
    await done;
    expect(outcome).toEqual({ value: expect.stringContaining('final') });
    expect(route.cancelled()).toBe(0);
  });

  test('a stop before the first progress waits for the return', async () => {
    const route = create();
    const { outcome, done } = invoke(route);
    await advance(10_000);
    suspend(limits.firstProgressMs * 5);
    await advance(1_000);
    expect(route.cancelled()).toBe(0);
    route.progress(route.kinds[0]!);
    route.complete('final');
    await advance(1);
    await done;
    expect(outcome).toEqual({ value: expect.stringContaining('final') });
    expect(route.cancelled()).toBe(0);
  });
});
