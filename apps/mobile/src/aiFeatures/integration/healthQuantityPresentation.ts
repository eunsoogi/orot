import {
  labels,
  comparisonText,
  type HealthEvidenceFormatting,
} from './healthContextDisplay';
import { t } from '../../i18n';
import { formatLocaleDateTime } from '../../i18n/dateDisplay';
import type { projectHealthContext } from '../../healthEvidence/healthContext/projection';
import type { EvidenceSourceDetailSection } from './evidenceSourcePresentation';
import type { HealthContextScope } from '../../healthEvidence/healthContext/scope';

/** Show the full sensor range alongside descriptive activity strata without a clinical classification. */
export function presentHealthQuantities(
  projected: ReturnType<typeof projectHealthContext>,
  scope: HealthContextScope,
  display?: HealthEvidenceFormatting,
): EvidenceSourceDetailSection[] {
  return projected.quantities.map((series, index) => {
    const step =
      series.concept === 'step_count' || series.concept === 'workout_duration';
    const mean = step
      ? series.meanRecordedDailySampleSum
      : series.meanOfRecordedDailyMeans;
    const quantity = (amount: number | null | undefined) =>
      display
        ? typeof amount === 'number'
          ? display.quantity(series.concept, amount, series.unit)
          : undefined
        : `${amount} ${series.unit}`;
    const range = (
      lower: number | null | undefined,
      upper: number | null | undefined,
    ) => {
      if (!display) return `${lower} ~ ${upper} ${series.unit}`;
      if (lower == null || upper == null || lower > upper) return;
      const low = quantity(lower);
      const high = quantity(upper);
      if (low === undefined || high === undefined) return;
      if (low === high)
        return lower === upper
          ? low
          : t('healthContextCopy.aggregatedApproximation', { value: low });
      return `${low} ~ ${high}`;
    };
    const sampleRange = range(series.minimumSample, series.maximumSample);
    const latest = series.latest && quantity(series.latest.amount);
    const comparison = comparisonText(series, display);
    return {
      title: t('healthContextCopy.sourceTitle', {
        label:
          display?.label(series.concept) ??
          labels[series.concept] ??
          series.concept,
        index: index + 1,
      }),
      rows: [
        {
          label: t('healthContextCopy.recordedDays'),
          value: t('healthContextCopy.daysRatio', {
            recorded: series.recordedDays,
            total: projected.calendarDays,
          }),
        },
        {
          label: t('healthContextCopy.sampleCount'),
          value: t('healthContextCopy.countValue', {
            count: series.sampleCount,
          }),
        },
        {
          label: step
            ? t('healthContextCopy.meanDailySampleSum')
            : t('healthContextCopy.meanDailyMeans'),
          value: quantity(mean) ?? t('healthContextCopy.noCalculation'),
        },
        {
          label: t('healthContextCopy.sampleRange'),
          value: sampleRange ?? t('healthContextCopy.noCalculation'),
        },
        ...(series.activityContext?.map(group => ({
          label: t(
            group.context === 'workout_overlap'
              ? 'healthContextCopy.workoutOverlap'
              : group.context === 'no_recorded_workout_overlap'
                ? 'healthContextCopy.noWorkoutOverlap'
                : 'healthContextCopy.activityUnknown',
          ),
          value: [
            range(group.minimum, group.maximum),
            t('healthContextCopy.countValue', { count: group.samples }),
          ]
            .filter(value => value !== undefined)
            .join(' '),
        })) ?? []),
        ...(series.activityContext
          ? [
              {
                label: t('healthContextCopy.aggregationBasis'),
                value: t('healthContextCopy.heartActivityNotice'),
              },
            ]
          : []),
        ...(series.latest && latest !== undefined
          ? [
              {
                label: t('healthContextCopy.latestMeasurement'),
                value: `${latest} ${formatLocaleDateTime(new Date(series.latest.occurredAt), 'ko-KR', { timeZone: scope.window.timeZone })}`,
              },
            ]
          : []),
        ...(comparison
          ? [
              {
                label: t('healthContextCopy.comparisonWeek'),
                value: comparison,
              },
            ]
          : []),
        ...(step
          ? [
              {
                label: t('healthContextCopy.aggregationBasis'),
                value: t('healthContextCopy.sampleSumNotice'),
              },
            ]
          : []),
      ],
    };
  });
}
