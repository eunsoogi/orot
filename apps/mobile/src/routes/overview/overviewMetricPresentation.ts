import { t } from '../../i18n';
import type { OverviewMetric } from './metricSelection';

export const overviewMetricTitle = (metric: OverviewMetric) =>
  ({
    sleep: t('overview.metricSleep'),
    heartRate: t('overview.metricHeartRate'),
    restingHeartRate: t('healthkit.commonObservations.restingHeartRate'),
    walkingHeartRate: t('healthkit.commonObservations.walkingHeartRateAverage'),
    bodyMass: t('overview.metricBodyMass'),
    steps: t('overview.metricSteps'),
    workouts: t('healthRecords.category.workouts'),
    bloodPressure: t('overview.metricBloodPressure'),
  })[metric];

export function chartMetricUnit(metric: OverviewMetric): string | undefined {
  switch (metric) {
    case 'sleep':
      return t('overview.duration.hoursMinutes', { hours: '–', minutes: '–' });
    case 'steps':
      return t('overview.metricUnit.steps');
    case 'bodyMass':
      return 'kg';
    case 'workouts':
      return t('overview.metricUnit.minutes');
    case 'bloodPressure':
      return 'mmHg';
    default:
      return undefined;
  }
}

export const overviewMetricSymbol = (metric: OverviewMetric) =>
  ({
    sleep: 'moon',
    heartRate: 'heart',
    restingHeartRate: 'heart',
    walkingHeartRate: 'heart',
    bodyMass: 'scalemass',
    steps: 'figure.walk',
    workouts: 'figure.run',
    bloodPressure: 'gauge',
  })[metric];
