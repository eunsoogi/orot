import { settleDeferredStepDisplay } from './settleDeferredStepDisplay';
import {
  overviewStepReadWindowCurrent,
  prepareOverviewStepHandoff,
  type OverviewStepReadPlan,
} from './overviewStepReadPlan';
import type { OverviewMetricProjection } from './metricProjection';

const window = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-15T12:00:00Z',
  timeZone: 'UTC',
};
const plan: OverviewStepReadPlan = {
  window,
  days: [],
  limitations: [],
  quantities: [],
};
const original = {
  metric: 'steps',
  latest: { date: '2026-10-14', value: 100 },
  comparison: { previous: 80 },
  days: [{ date: '2026-10-14', value: 100, partial: false }],
} as unknown as OverviewMetricProjection;

test('an absent or detached late continuity cannot erase or upgrade the admitted source', async () => {
  const late = Promise.resolve(async () => true);
  const admitted = prepareOverviewStepHandoff(plan, original, undefined);
  expect(admitted.read).toBeUndefined();
  expect(admitted.partial).toMatchObject({
    latest: { value: 100 },
    days: [{ partial: true }],
    comparison: null,
  });
  const arrival = await late;
  // Only a publication carrying the proof starts a stage. Its detached
  // arrival cannot alter the scope or interpretation of an older handoff.
  expect(admitted.read).toBeUndefined();
  expect(
    prepareOverviewStepHandoff(plan, original, arrival).read,
  ).toMatchObject({ plan, confirm: arrival });
});

test.each([
  { ...window, fromInclusive: '2026-10-02T00:00:00Z' },
  { ...window, timeZone: 'Asia/Seoul' },
])(
  'a held step read cannot replace the earlier civil window: %p',
  async next => {
    let now = window;
    let started!: () => void;
    const began = new Promise<void>(resolve => {
      started = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const publish = jest.fn();
    const result = settleDeferredStepDisplay({
      signal: new AbortController().signal,
      current: () => overviewStepReadWindowCurrent(plan, () => now),
      initial: async () => true,
      read: async () => {
        started();
        await gate;
        return { kind: 'ready', steps: original, confirm: async () => true };
      },
      publish,
    });
    await began;
    now = next;
    release();
    await expect(result).resolves.toBe('retired');
    expect(publish).not.toHaveBeenCalled();
  },
);

test('same-day clock movement does not invalidate the exact chart period', () => {
  expect(
    overviewStepReadWindowCurrent(plan, () => ({
      ...window,
      toExclusive: '2026-10-15T12:02:00Z',
    })),
  ).toBe(true);
});
