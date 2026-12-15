import type { HealthQuantitySeries } from '../types';
export const date = (day: number) => '2035-01-' + String(day).padStart(2, '0');

export function points(concept: string, source: string): HealthQuantitySeries {
  return {
    concept,
    source,
    unit: 'mmHg',
    days: Array.from({ length: 8 }, (_, index) => {
      const day = date(index + 3);
      const at = day + 'T12:00:00Z';
      return {
        date: day,
        samples: 1,
        firstAt: at,
        lastAt: at,
        mean: 90 + index,
        sum: 90 + index,
        minimum: 90 + index,
        maximum: 90 + index,
        latest: 90 + index,
      };
    }),
  };
}
