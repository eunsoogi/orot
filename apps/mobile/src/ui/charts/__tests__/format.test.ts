import { formatOverviewMetricValue } from '../../../routes/overview/metricFormatting';
import { overviewMetricChartData } from '../../../routes/overview/overviewMetricChart';
import {
  formatChartPosition,
  formatChartTick,
  formatChartPointValue,
  formatRangeAxisValue,
  formatChartValue,
} from '../format';

test('formats canonical health units consistently without rounding measurements', () => {
  expect(formatChartValue('steps', 1234, 'count')).toBe('1,234걸음');
  expect(formatChartValue('heartRate', 72.125, 'count/min')).toBe('72 BPM');
  expect(formatChartValue('bloodPressure', 120, 'mmHg')).toBe('120 mmHg');
  expect(formatChartValue('bodyMass', 72.35, 'kg')).toBe('72.35 kg');
});

test('keeps calendar-day identity instead of converting it through UTC', () => {
  expect(formatChartPosition('2026-01-01', 'day')).toBe('2026-01-01');
  expect(formatChartTick('2026-01-01', 'day')).toBe('01/01');
});

// Both consumers must agree at rounding boundaries without changing input units.
test.each([
  [0, '0분'],
  [-0, '-0분'],
  [0.4, '0분'],
  [0.5, '1분'],
  [59.4, '59분'],
  [59.5, '1시간 0분'],
  [60, '1시간 0분'],
  [90, '1시간 30분'],
  [119.5, '2시간 0분'],
  [480, '8시간 0분'],
  [1501, '25시간 1분'],
])('shares duration rounding for %s minutes', (value, expected) => {
  expect(formatChartValue('sleep', Number(value), 'min')).toBe(expected);
  expect(formatChartValue('workouts', Number(value), 'min')).toBe(expected);
  expect(formatOverviewMetricValue('workouts', Number(value), 'min')).toBe(
    value === 0.4 ? '0.4분' : expected,
  );
  expect(formatOverviewMetricValue('sleep', Number(value), 'min')).toBe(
    value === 0.4 ? '0.4분' : expected,
  );
});

test('does not reinterpret unsupported duration units or rate quantities', () => {
  expect(formatChartValue('sleep', 90, 'seconds')).toBe('90 seconds');
  expect(formatOverviewMetricValue('sleep', 90, 'seconds')).toBe('90 seconds');
  expect(formatChartValue('heartRate', 90, 'min')).toBe('90 min');
  expect(formatChartValue('heartRate', 90, 'count/min')).toBe('90 BPM');
});

test('uses truncated BPM on fractional ticks, visible tooltips and accessible selected values', () => {
  expect(formatRangeAxisValue(89.99, true)).toBe('89 BPM');
  expect(formatRangeAxisValue(89.96, false)).toBe('90');
  const point = {
    x: '2035-01-01',
    source: 'synthetic',
    value: 76.99,
    range: { minimum: 64.99, maximum: 89.99, samples: 3 },
  };
  const label = '최저 64 BPM, 최고 89 BPM, 평균 76 BPM';
  expect(formatChartPointValue('heartRate', point, 'count/min')).toBe(label);
  expect(
    formatChartPointValue(
      'heartRate',
      point,
      'count/min',
      'whole-bpm-overview',
    ),
  ).toBe(label);
  expect(formatChartValue('steps', 95.99, 'count/min')).toBe('95.99 count/min');
});

test.each([
  ['workouts', 0, 'min', '0분'],
  ['workouts', 0.24, 'min', '0.24분'],
  ['sleep', 0.24, 'min', '0.24분'],
  ['workouts', 74.3812468145, 'min', '1시간 14분'],
  ['heartRate', 0.75, 'count/min', '0.75 BPM'],
  ['heartRate', 77.9, 'count/min', '77 BPM'],
  ['bodyMass', 63.1254311541, 'kg', '63.125 kg'],
  ['bodyMass', 144.87500000001, 'lb', '144.875 lb'],
  ['bloodPressure', 128.25, 'mmHg', '128.25 mmHg'],
  ['bloodPressure', 16.2, 'kPa', '16.2 kPa'],
] as const)(
  'formats the selected %s reading %s %s',
  (metric, value, unit, label) => {
    const point = { x: '2035-01-01', source: 'synthetic', value };
    expect(formatChartPointValue(metric, point, unit)).toBe(label);
    expect(point.value).toBe(value);
  },
);

test('keeps missing, measured zero and the separate plotted position distinct', () => {
  const point = { x: '2035-01-01', source: 'synthetic', value: null };
  expect(formatChartPointValue('workouts', point, 'min')).toBe('측정되지 않음');
  expect(formatChartPointValue('sleep', { ...point, value: 0 }, 'min')).toBe(
    '0분',
  );
  const short = { ...point, value: 0, readingValue: 0.24 };
  expect(formatChartPointValue('sleep', short, 'min')).toBe('0.24분');
  expect(short.value).toBe(0);
  expect(formatChartValue('sleep', 0.24, 'min')).toBe('0분');
  expect(formatRangeAxisValue(0.75, true)).toBe('0 BPM');
});

test('keeps the established compact chart geometry and comparison resolution', () => {
  const chart = overviewMetricChartData({
    metric: 'sleep',
    unit: 'min',
    source: 'synthetic',
    measuredAt: '2035-01-01T00:00:00.000Z',
    timeZone: 'UTC',
    comparison: null,
    latest: { date: '2035-01-01', value: 0.24 },
    days: [{ date: '2035-01-01', value: 0.24, partial: false }],
  });
  const point = chart.series[0]!.points[0]!;
  expect(point.value).toBe(0);
  expect(formatChartPointValue('sleep', point, 'min')).toBe('0.24분');
  expect(formatOverviewMetricValue('sleep', 0.24, 'min', 'change')).toBe('0분');
  expect(
    formatOverviewMetricValue('heartRate', 0.75, 'count/min', 'change'),
  ).toBe('0 BPM');
  expect(formatChartPointValue('sleep', { ...point, value: 1 }, 'min')).toBe(
    '1분',
  );
});
