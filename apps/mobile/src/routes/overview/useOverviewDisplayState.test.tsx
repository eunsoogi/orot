import { act, renderHook } from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { overviewDisplayFacet } from './overviewTabReadFacets';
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

/** Capture render commits before the tab's passive owner retirement callback. */
test.each(['same-owner', 'retired-owner', 'compatibility'] as const)(
  'the first reveal projects only still-owned chart data (%s)',
  async mode => {
    const activeRead = { current: undefined };
    let ownerCurrent = true;
    const proof = () => ownerCurrent;
    const confirm =
      mode === 'compatibility'
        ? undefined
        : Object.assign(async () => proof(), { ownerCurrent: proof });
    const date = '2026-10-14';
    const steps: OverviewMetricProjection = {
      metric: 'steps',
      unit: 'count',
      source: 'Synthetic Watch',
      measuredAt: '2026-10-14T23:50:00Z',
      timeZone: 'UTC',
      latest: { date, value: 72 },
      days: [{ date, value: 72, partial: false }],
      comparison: null,
    };
    const firstFrames: {
      state: string;
      value: number | undefined;
      quantityTruncated: boolean;
      traceAttempt: number | undefined;
    }[] = [];
    function useFirstFrames({ visible }: { visible: boolean }) {
      const display = useOverviewDisplayState(activeRead, visible);
      const facet = overviewDisplayFacet(display);
      useLayoutEffect(() => {
        if (visible)
          firstFrames.push({
            state: facet.state,
            value: facet.metrics.steps?.latest?.value,
            quantityTruncated: facet.quantityTruncated,
            traceAttempt: facet.traceAttempt,
          });
      });
      return { display, facet };
    }
    const hook = await renderHook(useFirstFrames, {
      initialProps: { visible: false },
    });
    try {
      await act(() => {
        hook.result.current.display.publishChart(
          {
            selection: ['steps'],
            chart: { metrics: { steps }, quantityTruncated: true },
          },
          0,
          confirm,
          12,
        );
      });
      expect(hook.result.current.facet.metrics.steps?.latest?.value).toBe(72);
      if (mode !== 'same-owner') ownerCurrent = false;
      await hook.rerender({ visible: true });
      expect(hook.result.current.facet.selection).toEqual(['steps']);
      expect(firstFrames[0]).toEqual(
        mode === 'retired-owner'
          ? {
              state: 'loading',
              value: undefined,
              quantityTruncated: false,
              traceAttempt: undefined,
            }
          : {
              state: 'ready',
              value: 72,
              quantityTruncated: true,
              traceAttempt: 12,
            },
      );
      if (mode === 'retired-owner') {
        // A new receipt enables the current owner's newly published values.
        await act(() => {
          hook.result.current.display.publishChart(
            {
              selection: ['steps'],
              chart: {
                metrics: { steps: { ...steps, latest: { date, value: 84 } } },
                quantityTruncated: false,
              },
            },
            0,
            Object.assign(async () => true, { ownerCurrent: () => true }),
          );
        });
        expect(hook.result.current.facet.metrics.steps?.latest?.value).toBe(84);
      }
    } finally {
      await hook.unmount();
    }
  },
);
