import type { HealthQuantitySeries } from './types';

export const pressureSelectors = {
  'systolic-pressure': {
    concept: 'blood pressure systolic',
    unit: 'mmHg',
  },
  'diastolic-pressure': {
    concept: 'blood pressure diastolic',
    unit: 'mmHg',
  },
} as const;
export type PatternPressureMetric = keyof typeof pressureSelectors;

/** A claimed BP point requires one same-sensor, same-instant companion.
 * The companion proves measurement identity; it is not an outcome source. */
export function pairedPatternPressure(
  series: readonly HealthQuantitySeries[],
  metric: PatternPressureMetric,
) {
  const entries = Object.entries(pressureSelectors).map(([name, spec]) => {
    const matches = series.filter(
      row => row.concept === spec.concept && row.unit === spec.unit,
    );
    return { name, series: matches.length === 1 ? matches[0] : undefined };
  });
  const selected = entries.find(entry => entry.name === metric)?.series;
  const companion = entries.find(entry => entry.name !== metric)?.series;
  if (!selected || !companion || selected.source !== companion.source) return;
  const index = new Map<
    string,
    HealthQuantitySeries['days'][number] | undefined
  >();
  for (const row of companion.days)
    index.set(row.date, index.has(row.date) ? undefined : row);
  const selectedDates = new Set<string>();
  for (const row of selected.days) {
    if (selectedDates.has(row.date)) return;
    selectedDates.add(row.date);
  }
  return {
    source: selected.source,
    points: selected.days.filter(point => {
      const paired = index.get(point.date);
      return (
        point.samples === 1 &&
        point.firstAt === point.lastAt &&
        Number.isFinite(point.latest) &&
        point.latest > 0 &&
        paired?.samples === 1 &&
        Number.isFinite(paired.latest) &&
        paired.latest > 0 &&
        point.firstAt === paired.firstAt &&
        point.lastAt === paired.lastAt
      );
    }),
  };
}
