import { act, renderHook } from '@testing-library/react-native';
import type { OverviewMetricProjection } from './metricProjection';
import { useOverviewDisplayState } from './useOverviewDisplayState';

test.each([
  ['deferred packet read', async () => true, 'pending'],
  ['missing packet confirmation', undefined, 'partial-empty'],
] as const)(
  'withholds an unallocated daily total during %s',
  async (_case, confirm, status) => {
    const activeRead = { current: undefined };
    // An unfocused route delays packet reads while still publishing the initial chart.
    const hook = await renderHook(() =>
      useOverviewDisplayState(activeRead, false),
    );
    const date = '2026-10-14';
    const steps: OverviewMetricProjection = {
      metric: 'steps',
      unit: 'count',
      source: 'Synthetic Watch',
      measuredAt: '2026-10-14T23:50:00Z',
      timeZone: 'UTC',
      latest: { date, value: 999 },
      days: [{ date, value: 999, partial: false }],
      comparison: null,
    };
    await act(async () => {
      hook.result.current.publishChart(
        {
          selection: ['steps'],
          chart: {
            metrics: { steps },
            quantityTruncated: false,
            deferredSteps: {
              window: {
                fromInclusive: '2026-10-01T00:00:00Z',
                toExclusive: '2026-10-15T12:00:00Z',
                timeZone: 'UTC',
              },
              days: [],
              limitations: [],
              quantities: [],
            },
          },
        },
        0,
        confirm,
      );
    });
    expect(hook.result.current.state).toBe('ready');
    expect(hook.result.current.stepsStatus).toBe(status);
    expect(hook.result.current.metrics.steps).toBeUndefined();
    await hook.unmount();
  },
);
