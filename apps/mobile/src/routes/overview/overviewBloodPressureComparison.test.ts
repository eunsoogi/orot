import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport as report,
  syntheticPressure as pressure,
} from './testSupport/overviewBloodPressureFixture';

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

test('a missing device identifier is not one device', () => {
  const projection = projectOverviewBloodPressure(report, [
    ...pressure(at(2), 120, 80),
    ...pressure(at(9), 121, 80, { identifier: null }),
  ]).projection!;
  expect(projection.bloodPressure?.comparisonSkipped).toBe('devices');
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
