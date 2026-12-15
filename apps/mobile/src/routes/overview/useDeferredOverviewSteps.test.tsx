import { act, render } from '@testing-library/react-native';
import {
  StartupOverviewViewReceipts,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import { collectStartupOverviewReceipts } from '../../appEntry/collectStartupOverviewReceipts';
import { createStartupOverviewSettlement } from '../../appEntry/startupOverviewSettlement';
import { AppState, Text } from 'react-native';
import * as trace from '../../appEntry/coldOverviewTrace';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import { AppRuntimeActivation } from '../../appEntry/AppRuntimeActivation';
import {
  useDeferredOverviewSteps,
  type OverviewStepRequest,
} from './useDeferredOverviewSteps';
import { overviewMetricWindow } from './overviewMetricWindow';
import type { OverviewMetricProjection } from './metricProjection';

const mockReadDisplaySteps = jest.fn();
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').overviewStepsMock(
    mockReadDisplaySteps,
  ),
);

const projection = {
  metric: 'steps',
  days: [],
  latest: { date: '2026-10-01', value: 300 },
  unit: 'count',
  comparison: {
    recent: 300,
    previous: 100,
    recentDates: ['2026-10-01'],
    previousDates: ['2026-09-24'],
    recentCoverage: 1,
    previousCoverage: 1,
  },
} as unknown as OverviewMetricProjection;

function View({
  request,
  focused,
  revision,
}: {
  request: OverviewStepRequest;
  focused: boolean;
  revision: { current: number };
}) {
  const result = useDeferredOverviewSteps(request, true, focused, revision);
  const metric = result?.metric;
  if (metric === 'partial-empty') return <Text>partial-empty</Text>;
  return (
    <>
      <Text>{metric?.latest.value ?? result?.status}</Text>
      <OverviewCompactChanges
        available
        selected={['steps']}
        metrics={metric ? { steps: metric } : {}}
        stepsDeferred
      />
    </>
  );
}

test('Steps wait for reveal and settled exact result does not reopen on ordinary return', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const remove = jest.fn();
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove });
  jest.useFakeTimers();
  const revision = { current: 0 };
  const request: OverviewStepRequest = {
    plan: {
      quantities: [],
      days: [],
      limitations: [],
      window: overviewMetricWindow(new Date()),
    },
    confirm: async () => true,
    revision: 0,
  };
  const node = (active: boolean, focused = true) => (
    <AppRuntimeActivation.Provider value={active}>
      <View request={request} focused={focused} revision={revision} />
    </AppRuntimeActivation.Provider>
  );
  const write = jest.fn();
  const stop = trace.observeColdOverviewForTest(write, () => 100);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  mockReadDisplaySteps.mockImplementation(async (_plan, _signal, publish) => {
    await gate;
    publish(projection, async () => true);
    return 'published';
  });
  try {
    const view = await render(node(false));
    expect(view.getByText('pending')).toBeTruthy();
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(mockReadDisplaySteps).not.toHaveBeenCalled();
    expect(listener).not.toHaveBeenCalled();
    trace.armColdOverviewSteps?.(request.plan);
    trace.finishColdOverview('completed');
    await view.rerender(node(true));
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(view.queryByTestId('overview-recent-change-steps')).toBeNull();
    await act(async () => release());
    expect(view.getByText('300')).toBeTruthy();
    expect(view.getByTestId('overview-recent-change-steps')).toBeTruthy();
    expect(
      write.mock.calls.map(([event]) => [
        event.stage,
        event.outcome,
        event.attempt,
      ]),
    ).toEqual([
      ['reveal', 'completed', 0],
      ['read', 'started', 1],
      ['read', 'completed', 1],
      ['publication', 'completed', 1],
      ['commit', 'ready', 1],
    ]);
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    await view.rerender(node(true, false));
    await view.rerender(node(true, true));
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(view.getByText('300')).toBeTruthy();
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    listener.mockRestore();
    AppState.currentState = phase;
    jest.useRealTimers();
  }
});

test('a protected committed Steps continuation does not wait for the reveal it owns', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
  jest.useFakeTimers();
  mockReadDisplaySteps
    .mockClear()
    .mockImplementation(async (_plan, _signal, publish) => {
      publish(projection, async () => true);
      return 'published';
    });
  const settlement = createStartupOverviewSettlement();
  const lease = settlement.claim()!;
  const scope = collectStartupOverviewReceipts(lease.commit);
  const revision = { current: 1 };
  const confirm = jest.fn(async () => true);
  const request: OverviewStepRequest = {
    plan: {
      quantities: [],
      days: [],
      limitations: [],
      window: overviewMetricWindow(new Date()),
    },
    confirm,
    revision: 1,
  };
  function Ordinary({ selected }: { selected: boolean }) {
    const result = useDeferredOverviewSteps(request, selected, true, revision);
    useStartupOverviewGroupReceipt(
      'ordinary',
      result?.status === 'ready' ? 'ready' : undefined,
    );
    return (
      <Text>
        {result?.metric && result.metric !== 'partial-empty'
          ? result.metric.latest.value
          : 'pending'}
      </Text>
    );
  }
  const draw = (selected: boolean) => (
    <StartupOverviewViewReceipts.Provider value={scope}>
      <AppRuntimeActivation.Provider value={false}>
        <Ordinary selected={selected} />
      </AppRuntimeActivation.Provider>
    </StartupOverviewViewReceipts.Provider>
  );
  try {
    const view = await render(draw(true));
    await act(async () => jest.advanceTimersByTimeAsync(0));
    expect(mockReadDisplaySteps).not.toHaveBeenCalled();
    await act(async () => {
      scope.selection({
        state: 'resolved',
        expects: new Set(['healthSummary', 'possibility', 'workoutHeart']),
      });
      for (const group of [
        'nextVisit',
        'savedVisitQuestions',
        'dailySummary',
        'healthSummary',
        'possibility',
        'workoutHeart',
      ] as const) {
        scope.record(group, 'ready');
      }
    });
    await act(async () => jest.advanceTimersByTimeAsync(100));
    for (
      let attempt = 0;
      attempt < 40 && settlement.getSnapshot() !== 'settled';
      attempt++
    )
      await act(async () => jest.advanceTimersByTimeAsync(25));
    expect(settlement.getSnapshot()).toBe('settled');
    expect(view.getByText('300')).toBeTruthy();
    expect(confirm).toHaveBeenCalled();
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
    await view.rerender(draw(false));
    await view.rerender(draw(true));
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    listener.mockRestore();
    scope.retire();
    AppState.currentState = phase;
    jest.useRealTimers();
  }
});
