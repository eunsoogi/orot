import { act, render, screen } from '@testing-library/react-native';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import type { OverviewMetricProjection } from './metricProjection';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';

afterEach(() => jest.useRealTimers());

function metric(
  name: OverviewMetricProjection['metric'],
  unit: string,
  recent: number,
): OverviewMetricProjection {
  const dates = (first: number) =>
    Array.from(
      { length: 7 },
      (_, n) => `2026-11-${String(first + n).padStart(2, '0')}`,
    );
  return {
    metric: name,
    unit,
    measuredAt: null,
    source: 'Synthetic source',
    timeZone: 'Asia/Seoul',
    days: [],
    latest: { date: '2026-11-14', value: recent },
    comparison: {
      previous: 10,
      recent,
      previousCoverage: 6,
      recentCoverage: 7,
      previousDates: dates(1),
      recentDates: dates(8),
    },
  };
}

it('keeps the widget order, one comparison for heart, and no two-item cap', async () => {
  await render(
    <OverviewCompactChanges
      available
      selected={['sleep', 'heartRate', 'steps', 'workouts']}
      metrics={{
        sleep: metric('sleep', 'min', 34),
        heartRate: metric('heartRate', 'count/min', 20),
        restingHeartRate: metric('restingHeartRate', 'count/min', 7),
        walkingHeartRate: metric('walkingHeartRate', 'count/min', 21),
        steps: metric('steps', 'count', 28),
        workouts: { ...metric('workouts', 'min', 11), comparison: null },
        bodyMass: metric('bodyMass', 'kg', 9),
      }}
    />,
  );
  const rows = screen.getAllByTestId(
    /^overview-recent-change-(sleep|heartRate|steps|workouts|bodyMass)$/,
  );
  expect(rows.map(row => row.props.testID)).toEqual([
    'overview-recent-change-sleep',
    'overview-recent-change-heartRate',
    'overview-recent-change-steps',
  ]);
  expect(rows[0]).toHaveTextContent(/24분 늘었어요/u);
  expect(rows[1]).toHaveTextContent(/3 BPM 줄었어요/u);
  expect(rows[1].props.accessibilityLabel).toContain('기록된 날: 6일/7일');
  expect(rows[1].props.accessibilityLabel).not.toMatch(
    /Synthetic source|Asia\/Seoul/u,
  );
});

it('does not announce a change while unavailable or when the displayed delta rounds to zero', async () => {
  const metrics = { steps: metric('steps', 'count', 10.1) };
  const view = await render(
    <OverviewCompactChanges
      selected={['steps']}
      metrics={metrics}
      available={false}
    />,
  );
  expect(screen.queryByTestId('overview-recent-change-steps')).toBeNull();
  await view.rerender(
    <OverviewCompactChanges selected={['steps']} metrics={metrics} available />,
  );
  expect(screen.getByTestId('overview-recent-change-steps')).toHaveTextContent(
    /비슷해요/u,
  );
});

it('reserves pending comparison rows and replaces them with the settled result', async () => {
  jest.useFakeTimers();
  const selected = ['bodyMass', 'heartRate'] as const;
  const loaded = { bodyMass: metric('bodyMass', 'kg', 7) };
  const view = await render(
    <OverviewCompactChanges
      available={false}
      initialPending
      selected={selected}
      metrics={{}}
    />,
  );
  // The shared status line keeps its space, then names what it checks.
  expect(
    screen.getByTestId('overview-recent-changes-status-reserved', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  expect(
    screen.getByTestId('overview-recent-changes-status'),
  ).toHaveTextContent('최근 달라진 점을 확인하고 있어요.');
  expect(screen.queryByText('비교할 기록이 충분하지 않아요.')).toBeNull();
  await view.rerender(
    <OverviewCompactChanges available selected={selected} metrics={loaded} />,
  );
  expect(
    screen.queryByTestId('overview-recent-changes-status', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(
    screen.getByTestId('overview-recent-change-bodyMass'),
  ).toHaveTextContent(/줄었어요/u);
});

it('explains a shown Walking value without a comparison instead of dropping its row', async () => {
  const steps = { ...metric('steps', 'count', 28), comparison: null };
  const view = await render(
    <OverviewCompactChanges
      available
      selected={['sleep', 'steps']}
      metrics={{ sleep: metric('sleep', 'min', 34), steps }}
    />,
  );
  expect(
    screen.getByTestId('overview-recent-change-steps-unavailable'),
  ).toHaveTextContent('걸음수는 비교할 수 있는 기록이 충분하지 않아요.');
  expect(screen.queryByTestId('overview-recent-change-steps')).toBeNull();
  // With nothing comparable, the section-wide copy explains every row once.
  await view.rerender(
    <OverviewCompactChanges
      available
      selected={['steps']}
      metrics={{ steps }}
    />,
  );
  expect(
    screen.queryByTestId('overview-recent-change-steps-unavailable'),
  ).toBeNull();
  expect(screen.getByText('비교할 기록이 충분하지 않아요.')).toBeTruthy();
  // A comparable Walking value never shows the explanation.
  await view.rerender(
    <OverviewCompactChanges
      available
      selected={['sleep', 'steps']}
      metrics={{
        sleep: metric('sleep', 'min', 34),
        steps: metric('steps', 'count', 28),
      }}
    />,
  );
  expect(
    screen.queryByTestId('overview-recent-change-steps-unavailable'),
  ).toBeNull();
});

it('explains Walking when settled step records have no assignable total', async () => {
  await render(
    <OverviewCompactChanges
      available
      stepsDeferred
      stepsPartialEmpty
      selected={['sleep', 'steps']}
      metrics={{ sleep: metric('sleep', 'min', 34) }}
    />,
  );
  expect(
    screen.getByTestId('overview-recent-change-steps-unavailable'),
  ).toHaveTextContent('걸음수는 비교할 수 있는 기록이 충분하지 않아요.');
});
