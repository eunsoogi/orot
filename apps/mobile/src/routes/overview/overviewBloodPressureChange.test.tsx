import { render, screen } from '@testing-library/react-native';
import { OverviewCompactChanges } from './OverviewCompactChanges';
import { OverviewRecentHealthChange } from './OverviewRecentHealthChange';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import type { OverviewMetricProjection } from './metricProjection';
import {
  bloodPressureReport as report,
  syntheticPressure as pressure,
} from './overviewBloodPressureFixture';

// Synthetic values only. 12-01..12-07 is the previous week, 12-08..12-14 the
// recent week and 12-15 the partial today.
const at = (day: number, hour = 8) =>
  `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;

type Pair = readonly [day: number, systolic: number, diastolic: number];

const project = (
  previous: readonly Pair[],
  recent: readonly Pair[],
  extra: ReturnType<typeof pressure>[] = [],
  base = report,
) =>
  projectOverviewBloodPressure(base, [
    ...[...previous, ...recent].flatMap(([day, s, d]) =>
      pressure(at(day), s, d),
    ),
    ...extra.flat(),
  ]).projection!;

const sleep: OverviewMetricProjection = {
  metric: 'sleep',
  unit: 'min',
  measuredAt: null,
  source: 'Synthetic source',
  timeZone: 'UTC',
  days: [],
  latest: { date: '2026-12-14', value: 420 },
  comparison: {
    previous: 400,
    recent: 420,
    previousCoverage: 7,
    recentCoverage: 7,
    previousDates: report.days.slice(0, 7).map(day => day.date),
    recentDates: report.days.slice(7, 14).map(day => day.date),
  },
};

async function renderChanges(
  bloodPressure: OverviewMetricProjection,
  withSleep = true,
) {
  return render(
    <OverviewCompactChanges
      available
      selected={withSleep ? ['sleep', 'bloodPressure'] : ['bloodPressure']}
      metrics={withSleep ? { sleep, bloodPressure } : { bloodPressure }}
    />,
  );
}

const row = () => screen.getByTestId('overview-recent-change-bloodPressure');

test.each([
  ['both up', 124, 82, '혈압 하루 평균이 수축기 4, 이완기 2 mmHg 높아졌어요'],
  ['both down', 116, 78, '혈압 하루 평균이 수축기 4, 이완기 2 mmHg 낮아졌어요'],
  ['both same', 120, 80, '혈압 하루 평균이 비슷해요'],
  [
    'up and down',
    124,
    78,
    '혈압 하루 평균이 수축기는 4 mmHg 높아지고 이완기는 2 mmHg 낮아졌어요',
  ],
  [
    'down and up',
    116,
    82,
    '혈압 하루 평균이 수축기는 4 mmHg 낮아지고 이완기는 2 mmHg 높아졌어요',
  ],
  [
    'systolic only',
    124,
    80,
    '혈압 하루 평균이 수축기는 4 mmHg 높아지고 이완기는 비슷해요',
  ],
  [
    'diastolic only',
    120,
    78,
    '혈압 하루 평균이 수축기는 비슷하고 이완기는 2 mmHg 낮아졌어요',
  ],
])(
  'states the %s case as one systolic-first line (AC-C1)',
  async (_case, systolic, diastolic, sentence) => {
    await renderChanges(
      project([[2, 120, 80]], [[9, systolic, diastolic]]),
      false,
    );
    expect(row()).toHaveTextContent(sentence);
    expect(row()).not.toHaveTextContent(/좋아|나빠|정상|주의|위험/u);
  },
);

test('one recorded day per week is enough; an empty week gets the unavailable note (AC-C2)', async () => {
  const recent: Pair[] = [9, 10, 11, 12, 13, 14].map(day => [day, 122, 80]);
  const compared = project([[3, 120, 80]], recent);
  expect(compared.bloodPressure?.comparison).toMatchObject({
    previous: { recordedDays: 1 },
    recent: { recordedDays: 6 },
  });
  const view = await renderChanges(compared);
  expect(row()).toHaveTextContent(/수축기는 2 mmHg 높아지고/u);
  expect(
    screen.queryByTestId('overview-recent-change-bloodPressure-unavailable'),
  ).toBeNull();
  await view.unmount();

  const skipped = project([], recent);
  expect(skipped.comparison).toBeNull();
  expect(skipped.bloodPressure?.comparisonSkipped).toBe('unavailable');
  await renderChanges(skipped);
  expect(
    screen.queryByTestId('overview-recent-change-bloodPressure'),
  ).toBeNull();
  expect(
    screen.getByTestId('overview-recent-change-bloodPressure-unavailable'),
  ).toHaveTextContent('혈압은 비교할 수 있는 기록이 충분하지 않아요.');
  expect(screen.queryByText(/3일/u)).toBeNull();
});

test('without another comparison row only the section empty copy shows', async () => {
  await renderChanges(project([], [[9, 122, 80]]), false);
  expect(
    screen.queryByTestId('overview-recent-change-bloodPressure-unavailable'),
  ).toBeNull();
  expect(screen.getByText('비교할 기록이 충분하지 않아요.')).toBeTruthy();
});

test('a device change skips the comparison but keeps the tile value (AC-C3)', async () => {
  const projection = projectOverviewBloodPressure(report, [
    ...pressure(at(2), 120, 80, { sensor: 'a.cuff:A' }),
    ...pressure(at(9), 130, 85, { sensor: 'b.cuff:B' }),
  ]).projection!;
  expect(projection.comparison).toBeNull();
  expect(projection.bloodPressure).toMatchObject({
    systolic: 130,
    diastolic: 85,
    comparisonSkipped: 'devices',
  });
  await renderChanges(projection);
  expect(
    screen.getByTestId('overview-recent-change-bloodPressure-unavailable'),
  ).toHaveTextContent('혈압은 측정 기기가 달라 비교하지 않았어요.');
});

test('a missing device identifier is not one device', () => {
  const projection = projectOverviewBloodPressure(report, [
    ...pressure(at(2), 120, 80),
    ...pressure(at(9), 121, 80, { identifier: null }),
  ]).projection!;
  expect(projection.bloodPressure?.comparisonSkipped).toBe('devices');
});

test('rounds the actual difference per component, not the rounded ends (AC-C4)', async () => {
  const view = await renderChanges(
    project([[2, 120, 80]], [[9, 120.4, 79.6]]),
    false,
  );
  expect(row()).toHaveTextContent('혈압 하루 평균이 비슷해요');
  await view.unmount();
  await renderChanges(project([[2, 120, 80]], [[9, 120.6, 78.6]]), false);
  expect(row()).toHaveTextContent(
    '혈압 하루 평균이 수축기는 1 mmHg 높아지고 이완기는 1 mmHg 낮아졌어요',
  );
});

test('averages recorded-day means; one-sided-only days are not recorded days (AC-C6)', () => {
  const projection = project(
    [
      [2, 110, 70],
      [3, 130, 90],
    ],
    [[9, 120, 80]],
    [
      pressure(at(2, 12), 130, 90),
      pressure(at(4), 180, 0, { only: 'systolic' }),
      pressure(at(10), 0, 50, { only: 'diastolic' }),
    ],
  );
  expect(projection.bloodPressure?.comparison).toMatchObject({
    previous: { systolic: 125, diastolic: 85, recordedDays: 2 },
    recent: { systolic: 120, diastolic: 80, recordedDays: 1 },
  });
  expect(projection.comparison).toMatchObject({
    previousCoverage: 2,
    recentCoverage: 1,
  });
});

test('another unit, a read limit or too few complete days skip the comparison', () => {
  const pairs: [readonly Pair[], readonly Pair[]] = [
    [[2, 120, 80]],
    [[9, 122, 80]],
  ];
  const mixed = project(...pairs, [pressure(at(5), 16, 10, { unit: 'kPa' })]);
  expect(mixed.bloodPressure?.comparisonSkipped).toBe('unavailable');
  const limited = project(...pairs, [], {
    ...report,
    limitations: ['quantity_sensor_series_limit_reached'],
  });
  expect(limited.bloodPressure?.comparisonSkipped).toBe('unavailable');
  const short = project([], [[9, 122, 80]], [], {
    ...report,
    days: report.days.slice(1),
  });
  expect(short.bloodPressure?.comparisonSkipped).toBe('unavailable');
});

test('the period card shows each pair and reads both components (§6.4)', async () => {
  const projection = project([[2, 128.2, 82]], [[9, 132, 79.6]]);
  await render(
    <OverviewRecentHealthChange
      metric={projection}
      title="혈압"
      formatValue={() => 'unused'}
    />,
  );
  const card = screen.getByTestId('overview-recent-change-bloodPressure');
  expect(card).toHaveTextContent(/128\u2060\/\u206082 mmHg/u);
  expect(card).toHaveTextContent(/132\u2060\/\u206080 mmHg/u);
  expect(card).not.toHaveTextContent(/unused/u);
  expect(card.props.accessibilityLabel).toContain(
    '이전 7일. 2026-12-01–2026-12-07. 수축기 128, 이완기 82 mmHg. 기록된 날: 1일/7일',
  );
  expect(card.props.accessibilityLabel).toContain(
    '수축기 132, 이완기 80 mmHg. 기록된 날: 1일/7일',
  );
  expect(card.props.accessibilityLabel).not.toMatch(
    /\d\u2060?\/\u2060?\d+ mmHg/u,
  );
});

test('the spoken line names both components for each period', async () => {
  await renderChanges(project([[2, 128, 82]], [[9, 132, 80]]), false);
  expect(row().props.accessibilityLabel).toContain(
    '이전 7일. 2026-12-01–2026-12-07. 수축기 128, 이완기 82 mmHg. 기록된 날: 1일/7일. 최근 7일',
  );
});

test('blood pressure keeps a skeleton line while loading', async () => {
  await render(
    <OverviewCompactChanges
      available={false}
      initialPending
      selected={['sleep', 'bloodPressure']}
      metrics={{}}
    />,
  );
  expect(
    screen.getByTestId('overview-recent-changes-skeleton', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  // One placeholder row per selected widget: sleep and blood pressure.
  expect(JSON.stringify(screen.toJSON()).match(/"width":"58%"/gu)).toHaveLength(
    2,
  );
});
