import type { projectHealthContext } from '../../healthEvidence/healthContext/projection';
import { t } from '../../i18n';

/** Presentation labels only; unknown concept and stage identifiers retain their original fallback. */
export const labels: Readonly<Record<string, string>> = {
  'blood pressure systolic': t('healthContextCopy.systolic'),
  'blood pressure diastolic': t('healthContextCopy.diastolic'),
  heart_rate: t('healthContextCopy.heartRate'),
  body_mass: t('healthContextCopy.bodyMass'),
  step_count: t('healthContextCopy.steps'),
  workout_duration: t('healthContextCopy.workoutDuration'),
};
export interface HealthEvidenceFormatting {
  readonly label: (concept: string) => string;
  readonly quantity: (
    concept: string,
    amount: number,
    unit: string,
    purpose?: 'change',
  ) => string | undefined;
}

/** Reuse existing metric copy without treating inherited property names as labels. */
export function healthContextMetricLabel(concept: string): string | undefined {
  const key =
    concept === 'resting_heart_rate'
      ? 'healthContextCopy.restingHeartRate'
      : concept === 'walking_heart_rate_average'
        ? 'healthContextCopy.walkingHeartRate'
        : undefined;
  return key
    ? t(key)
    : Object.hasOwn(labels, concept)
      ? labels[concept]
      : undefined;
}

export const stages: Readonly<Record<string, string>> = {
  asleepCore: t('healthContextCopy.sleepCore'),
  asleepDeep: t('healthContextCopy.sleepDeep'),
  asleepREM: t('healthContextCopy.sleepREM'),
  asleepUnspecified: t('healthContextCopy.sleepUnspecified'),
  awake: t('healthContextCopy.awake'),
  inBed: t('healthContextCopy.inBed'),
  unsupported: t('healthContextCopy.unsupportedStage'),
};

/** Missing comparisons remain absent; preserve the original sign, unit and recorded-day counts. */
export function comparisonText(
  series: ReturnType<typeof projectHealthContext>['quantities'][number],
  display?: HealthEvidenceFormatting,
) {
  const { difference, previousRecordedDays, recentRecordedDays } =
    series.comparison;
  if (difference === null) return '';
  if (display) {
    const magnitude = display.quantity(
      series.concept,
      Math.abs(difference),
      series.unit,
      'change',
    );
    // When canonical display resolution erases a change, omission is more
    // accurate than a signed zero. A genuine zero still has a visible value.
    if (
      magnitude === undefined ||
      (difference !== 0 &&
        magnitude === display.quantity(series.concept, 0, series.unit))
    )
      return '';
    const sign = difference === 0 ? '' : difference > 0 ? '+' : '-';
    return t('healthContextCopy.readableComparisonValue', {
      change: sign + magnitude,
      previous: previousRecordedDays,
      recent: recentRecordedDays,
    });
  }
  return t('healthContextCopy.comparisonValue', {
    difference: `${difference > 0 ? '+' : ''}${difference}`,
    unit: series.unit,
    previous: previousRecordedDays,
    recent: recentRecordedDays,
  });
}
