import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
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

it('selects only one meaningful change by visible widget order', async () => {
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
  ]);
  expect(rows[0]).toHaveTextContent(/24분 늘었어요/u);
  expect(rows[0]).toHaveTextContent(/최근 7일, 기록된 날 평균/u);
  expect(rows[0].props.accessibilityLabel).toContain('기록된 날: 6일/7일');
  expect(rows[0].props.accessibilityLabel).not.toMatch(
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
  expect(screen.queryByTestId('overview-recent-change-evidence')).toBeNull();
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
  expect(
    screen.queryByText('비교할 기록이 쌓이면 달라진 점을 알려드려요.'),
  ).toBeNull();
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

it('prefers a changed enabled metric over stability and uses the valid equal-clock observation', async () => {
  const common = metric('steps', 'count', 28);
  await render(
    <OverviewCompactChanges
      available
      selected={['sleep', 'steps']}
      metrics={{
        sleep: metric('sleep', 'min', 10),
        steps: {
          ...common,
          comparison: null,
          sameTimeSteps: {
            previous: 2000,
            recent: 1010,
            previousDate: '2026-11-14',
            recentDate: '2026-11-15',
          },
        },
      }}
    />,
  );
  expect(screen.queryByTestId('overview-recent-change-sleep')).toBeNull();
  expect(screen.getByTestId('overview-recent-change-steps')).toHaveTextContent(
    '오늘, 어제 같은 시간까지와 비교해 990걸음 덜 걸었어요.',
  );
});

it('distinguishes missing comparison data from a failed read', async () => {
  const view = await render(
    <OverviewCompactChanges available selected={['steps']} metrics={{}} />,
  );
  expect(
    screen.getByText('비교할 기록이 쌓이면 달라진 점을 알려드려요.'),
  ).toBeTruthy();
  await view.rerender(
    <OverviewCompactChanges
      available={false}
      failed
      selected={['steps']}
      metrics={{}}
    />,
  );
  expect(
    screen.queryByText('비교할 기록이 쌓이면 달라진 점을 알려드려요.'),
  ).toBeNull();
  expect(screen.getByTestId('overview-recent-changes-status')).toBeVisible();
});

it('uses the full-week average only when both weeks have complete coverage', async () => {
  const steps = metric('steps', 'count', 1000);
  await render(
    <OverviewCompactChanges
      available
      selected={['steps']}
      metrics={{
        steps: {
          ...steps,
          comparison: { ...steps.comparison!, previousCoverage: 7 },
        },
      }}
    />,
  );
  const finding = screen.getByTestId('overview-recent-change-steps');
  expect(finding).toHaveTextContent('최근 7일, 하루 평균 990걸음 더 걸었어요.');
  expect(finding.props.accessibilityLabel).toMatch(
    /^최근 7일, 하루 평균 990걸음 더 걸었어요/u,
  );
  expect(StyleSheet.flatten(finding.props.style)).toMatchObject(
    appTypography.title3,
  );
  const heading = screen.getByTestId('overview-recent-changes');
  expect(StyleSheet.flatten(heading.props.style)).toMatchObject(
    appTypography.sectionLarge,
  );
  const amount = screen.getByTestId('overview-recent-change-evidence');
  expect(amount).toHaveTextContent('990걸음');
  expect(StyleSheet.flatten(amount.props.style)?.color).toBe(
    appColors.primaryText,
  );
});

it('labels a heart-rate change with the recorded-day averaging basis only once', async () => {
  const heart = metric('heartRate', 'count/min', 63);
  await render(
    <OverviewCompactChanges
      available
      selected={['heartRate']}
      metrics={{
        heartRate: {
          ...heart,
          comparison: { ...heart.comparison!, previous: 70 },
        },
      }}
    />,
  );
  const finding = screen.getByTestId('overview-recent-change-heartRate');
  expect(finding).toHaveTextContent(
    '최근 7일, 기록된 날 평균 심박수가 7 BPM 줄었어요.',
  );
  expect(finding.props.accessibilityLabel).toMatch(
    /^최근 7일, 기록된 날 평균 심박수가 7 BPM 줄었어요\./u,
  );
});
