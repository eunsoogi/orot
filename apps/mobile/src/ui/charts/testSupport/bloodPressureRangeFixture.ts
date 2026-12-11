import type { ChartData, ChartPoint } from '../types';

// Synthetic values. Day 1 has two pairs, day 2 none, day 3 one.
export function day(
  x: string,
  mean: number | null,
  minimum = mean,
  maximum = mean,
  samples = 1,
): ChartPoint {
  return mean === null
    ? { x, value: null, source: 'synthetic' }
    : {
        x,
        value: mean,
        source: 'synthetic',
        range: { minimum: minimum!, maximum: maximum!, samples },
      };
}
export function rangeData(high: number, low: number): ChartData {
  return {
    metric: 'bloodPressure',
    coverage: { requested: 'week', displayed: 'partial', status: 'partial' },
    series: [
      {
        id: 'systolic',
        label: '수축기',
        unit: 'mmHg',
        style: 'primary',
        points: [
          day('2026-12-10', 125, 120, 130, 2),
          day('2026-12-11', null),
          day('2026-12-12', high),
        ],
      },
      {
        id: 'diastolic',
        label: '이완기',
        unit: 'mmHg',
        style: 'secondary',
        points: [
          day('2026-12-10', 85, 80, 90, 2),
          day('2026-12-11', null),
          day('2026-12-12', low),
        ],
      },
    ],
  };
}
