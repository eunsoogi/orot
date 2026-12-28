import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { reportObservation } from './dailyReportFailureStageFixtures';

export const outsideNumericProbeId = 'synthetic-numeric-outside';
/** The comparison's prior day really exists but is outside the authorized Daily read. */
export async function seedOutsideNumericProbe(database: SqlDatabase) {
  const at = '2034-12-31T01:00:00Z';
  await createRecordRepository(database).put('health_observation', {
    ...reportObservation,
    id: outsideNumericProbeId,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    value: { kind: 'quantity', amount: 123, unit: 'count/min' },
  });
}

export const numericProbeScope = {
  days: 1,
  topics: ['measurements'],
  detail: 'summary',
} as const;
export const numericProbeThreshold = {
  threshold: {
    concept: 'heart_rate',
    unit: 'count/min',
    operator: 'gte',
    value: 70,
  },
};
export const numericProbeComparisonOutside = {
  comparison: {
    before: { fromDate: '2034-12-31', toDateExclusive: '2035-01-01' },
    after: { fromDate: '2035-01-01', toDateExclusive: '2035-01-02' },
  },
};
export const numericProbeCases = [
  {
    name: 'absent',
    initial: { ...numericProbeScope },
    corrected: { ...numericProbeScope },
    accept: true,
  },
  {
    name: 'optional-empty-string',
    initial: { ...numericProbeScope, numeric: '' },
    corrected: { ...numericProbeScope },
    accept: true,
  },
  {
    name: 'optional-empty-object',
    initial: { ...numericProbeScope, numeric: {} },
    corrected: { ...numericProbeScope },
    accept: true,
  },
  {
    name: 'optional-empty-widened',
    initial: { ...numericProbeScope, numeric: '' },
    corrected: { ...numericProbeScope, days: 2 },
    accept: false,
  },
  {
    name: 'explicit-overlap-dropped',
    initial: {
      ...numericProbeScope,
      numeric: 'diff:2035-01-01,2035-01-02,2035-01-01,2035-01-02',
    },
    corrected: { ...numericProbeScope },
    accept: false,
  },
  {
    name: 'explicit-count-changed',
    initial: {
      ...numericProbeScope,
      numeric: 'count:heart_rate,count/min,ge,70',
    },
    corrected: {
      ...numericProbeScope,
      numeric: {
        threshold: {
          ...numericProbeThreshold.threshold,
          operator: 'gte',
          value: 80,
        },
      },
    },
    accept: false,
  },
  {
    name: 'valid-threshold-object',
    initial: { ...numericProbeScope, numeric: numericProbeThreshold },
    corrected: { ...numericProbeScope, numeric: numericProbeThreshold },
    accept: true,
    numeric: 'threshold',
  },
  {
    name: 'valid-threshold-compact',
    initial: {
      ...numericProbeScope,
      numeric: 'count:heart_rate,count/min,gte,70',
    },
    corrected: { ...numericProbeScope, numeric: numericProbeThreshold },
    accept: true,
    numeric: 'threshold',
  },
  {
    name: 'valid-comparison-outside',
    initial: { ...numericProbeScope, numeric: numericProbeComparisonOutside },
    corrected: { ...numericProbeScope, numeric: numericProbeComparisonOutside },
    accept: true,
    numeric: 'comparison',
  },
] as const;

/** The existing typed numeric reply may say it is unavailable. Ordinary
 * value evidence is not a computed answer to a requested threshold or diff. */
export function containsNumericFact(
  value: unknown,
  kind: 'threshold' | 'comparison',
): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value))
    return value.some(item => containsNumericFact(item, kind));
  const object = value as Record<string, unknown>;
  const unavailable = object.numericUnavailable as
    Record<string, unknown> | undefined;
  if (unavailable?.[kind] === 'not_available_in_selected_topic_and_period')
    return true;
  if (
    kind === 'comparison' &&
    object.reason === 'requested_window_outside_daily_report_window'
  )
    return true;
  const days = object.thresholdDays as Record<string, unknown> | undefined;
  if (
    kind === 'threshold' &&
    days?.matchingDays === 1 &&
    days.recordedDays === 1
  )
    return true;
  return Object.values(object).some(item => containsNumericFact(item, kind));
}
