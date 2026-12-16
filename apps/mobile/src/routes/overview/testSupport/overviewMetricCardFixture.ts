import type { OverviewMetricProjection } from '../metricProjection';
import type { OverviewMetric } from '../metricSelection';

export function metricCardProjection(
  metric: OverviewMetric,
  value: number,
): OverviewMetricProjection {
  const unit = {
    sleep: 'min',
    heartRate: 'count/min',
    restingHeartRate: 'count/min',
    walkingHeartRate: 'count/min',
    bodyMass: 'kg',
    steps: 'count',
    workouts: 'min',
    bloodPressure: 'mmHg',
  }[metric];
  return {
    metric,
    unit,
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-14T10:00:00Z',
    latest: { date: '2026-10-14', value },
    timeZone: 'Asia/Seoul',
    days: [{ date: '2026-10-14', value, partial: false }],
    comparison: null,
  };
}
