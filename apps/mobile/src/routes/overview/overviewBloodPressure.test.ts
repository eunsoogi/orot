import { groupBloodPressureObservations } from '../../healthkit/healthRecordsLibraryModel';
import type { HealthObservation } from '@orot/domain';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import { overviewMetricChartData } from './overviewMetricChart';
import {
  bloodPressureReport as report,
  syntheticPressure as pressure,
} from './testSupport/overviewBloodPressureFixture';

const project = (...items: ReturnType<typeof pressure>[]) =>
  projectOverviewBloodPressure(report, items.flat());

test('one-sided records are left out of every value without a tile count (AC-W2)', () => {
  const { projection, unpaired } = project(
    pressure('2026-12-13T08:00:00Z', 120, 80),
    pressure('2026-12-14T08:00:00Z', 124, 82),
    pressure('2026-12-15T08:00:00Z', 128, 84),
    pressure('2026-12-15T09:00:00Z', 170, 0, { only: 'systolic' }),
    pressure('2026-12-15T10:00:00Z', 0, 40, { only: 'diastolic' }),
  );
  expect(unpaired).toBe(false);
  expect(projection?.bloodPressure).toMatchObject({
    systolic: 128,
    diastolic: 84,
    excluded: 2,
  });
  expect(projection?.measuredAt).toBe('2026-12-15T08:00:00Z');
  const days = projection!.bloodPressure!.days;
  expect(days.reduce((sum, day) => sum + day.samples, 0)).toBe(3);
  expect(days.at(-1)).toMatchObject({
    date: '2026-12-15',
    partial: true,
    systolic: { mean: 128 },
  });
});

test('a day with two pairs shows their means and ranges; the headline is the later pair (AC-W3)', () => {
  const { projection } = project(
    pressure('2026-12-10T20:00:00Z', 130, 90),
    pressure('2026-12-10T08:00:00Z', 120, 80),
  );
  expect(projection?.bloodPressure).toMatchObject({
    systolic: 130,
    diastolic: 90,
  });
  const day = projection!.bloodPressure!.days.find(
    item => item.date === '2026-12-10',
  );
  expect(day).toEqual({
    date: '2026-12-10',
    partial: false,
    samples: 2,
    systolic: { mean: 125, minimum: 120, maximum: 130 },
    diastolic: { mean: 85, minimum: 80, maximum: 90 },
  });
  const chart = overviewMetricChartData(projection!);
  const point = (id: string) =>
    chart.series
      .find(series => series.id === id)!
      .points.find(item => item.x === '2026-12-10');
  expect(point('systolic')).toMatchObject({
    value: 125,
    range: { minimum: 120, maximum: 130, samples: 2 },
  });
  expect(point('diastolic')).toMatchObject({
    value: 85,
    range: { minimum: 80, maximum: 90, samples: 2 },
  });
});

test('never pairs by nearby time: components without a shared correlation stay unpaired', () => {
  const result = project(
    pressure('2026-12-10T08:00:00Z', 120, 80, { correlation: null }),
  );
  expect(result).toEqual({ projection: null, unpaired: true });
  expect(projectOverviewBloodPressure(report, [])).toEqual({
    projection: null,
    unpaired: false,
  });
});

test('invalid, conflicting and non-mmHg pairs are excluded; identical device copies count once', () => {
  const at = '2026-12-12T07:30:00Z';
  const { projection } = project(
    pressure('2026-12-11T08:00:00Z', 80, 80),
    pressure('2026-12-11T09:00:00Z', 70, 90),
    pressure('2026-12-11T10:00:00Z', Number.NaN, 60),
    pressure('2026-12-11T11:00:00Z', 118, 76, { unit: 'kPa' }),
    pressure(at, 140, 90, { sensor: 'b.cuff:B' }),
    pressure(at, 150, 90, { sensor: 'a.cuff:A' }),
    pressure('2026-12-13T07:30:00Z', 122, 78, { sensor: 'b.cuff:B' }),
    pressure('2026-12-13T07:30:00Z', 122, 78, { sensor: 'a.cuff:A' }),
  );
  const detail = projection!.bloodPressure!;
  expect(detail.excluded).toBe(6);
  expect(detail.mixedUnits).toBe(true);
  expect(detail.days.reduce((sum, day) => sum + day.samples, 0)).toBe(1);
  expect(detail.sensors).toEqual(['a.cuff:A']);
  expect(detail.days.filter(day => day.samples).map(day => day.date)).toEqual([
    '2026-12-13',
  ]);
});

test('keeps each device of admitted pairs and marks a missing identifier', () => {
  const { projection } = project(
    pressure('2026-12-03T08:00:00Z', 120, 80, { sensor: 'a.cuff:A' }),
    pressure('2026-12-12T08:00:00Z', 121, 79, { sensor: 'b.cuff:B' }),
    pressure('2026-12-13T08:00:00Z', 119, 78, {
      sensor: 'health:',
      identifier: null,
    }),
  );
  expect(projection?.bloodPressure?.sensors).toEqual([
    '',
    'a.cuff:A',
    'b.cuff:B',
  ]);
  expect(projection?.comparison).toBeNull();
});

test('days without a pair stay empty in the seven-day chart', () => {
  const { projection } = project(
    pressure('2026-12-09T08:00:00Z', 118, 76),
    pressure('2026-12-12T08:00:00Z', 122, 79),
  );
  const chart = overviewMetricChartData(projection!);
  expect(chart.metric).toBe('bloodPressure');
  expect(chart.series.map(series => [series.id, series.style])).toEqual([
    ['systolic', 'primary'],
    ['diastolic', 'secondary'],
  ]);
  const systolic = chart.series[0]!.points;
  expect(systolic.map(point => point.x)).toEqual([
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
    '2026-12-14',
    '2026-12-15',
  ]);
  expect(systolic.map(point => point.value)).toEqual([
    118,
    null,
    null,
    122,
    null,
    null,
    null,
  ]);
  expect(systolic[1]).not.toHaveProperty('range');
  expect(chart.coverage).toMatchObject({
    status: 'partial',
    displayed: '기록 2일 / 전체 7일',
  });
});

test('Records and Home count the same pairs from the same components', () => {
  const components = [
    pressure('2026-12-10T08:00:00Z', 120, 80),
    pressure('2026-12-10T09:00:00Z', 124, 82, { concept: 'underscored' }),
    pressure('2026-12-11T08:00:00Z', 126, 0, { only: 'systolic' }),
  ].flat();
  const records = groupBloodPressureObservations(
    components as unknown as HealthObservation[],
  );
  const paired = records.filter(item => item.systolic && item.diastolic);
  const { projection } = projectOverviewBloodPressure(report, components);
  const detail = projection!.bloodPressure!;
  // The underscored pair is not blood pressure on either surface.
  expect(records).toHaveLength(2);
  expect(paired).toHaveLength(1);
  expect(detail.days.reduce((sum, day) => sum + day.samples, 0)).toBe(1);
  expect(records.length - paired.length).toBe(detail.excluded);
});

test.each([
  ['one-sided', { only: 'systolic' as const }],
  ['uncorrelated', { correlation: null }],
])('a %s kPa record still marks other units in the period', (name, extra) => {
  const { projection } = project(
    pressure('2026-12-14T08:00:00Z', 120, 80),
    pressure('2026-12-14T09:00:00Z', 16, 11, { unit: 'kPa', ...extra }),
  );
  expect(projection?.bloodPressure).toMatchObject({
    systolic: 120,
    diastolic: 80,
    mixedUnits: true,
  });
});
