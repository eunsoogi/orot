import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import type { TypedHeartRateCategory } from '../../healthEvidence/typedHeartRateEvidence';
import type { setup } from './conversationHistoryDisplayFixture';

export const measurementPeriodWindow = {
  fromInclusive: '2026-10-01T00:00:00.000Z',
  toExclusive: '2026-10-05T00:00:00.000Z',
  timeZone: 'UTC',
} as const;

export const measurementAt = '2026-10-03T12:00:00.000Z';

export const makeMeasurementObservation = (
  id: string,
  concept: string,
  amount: number,
  unit: string,
  sourceSystem?: 'healthkit',
  endedAt = measurementAt,
) => ({
  id,
  effectiveAt: measurementAt,
  endedAt,
  ingestedAt: measurementAt,
  recordedAt: measurementAt,
  provenance: {
    origin: sourceSystem ? ('imported' as const) : ('user_reported' as const),
    sourceRecordIds: [id],
    ...(sourceSystem ? { source: { system: sourceSystem } } : {}),
  },
  reviewState: { status: 'unreviewed' as const },
  observationKind: 'measurement' as const,
  concept,
  value: { kind: 'quantity' as const, amount, unit },
});

export async function liveMeasurementPeriodSource(
  f: Awaited<ReturnType<typeof setup>>,
  measurementKinds?: readonly string[],
  typedHeartRateCategory?: TypedHeartRateCategory,
) {
  const scope = {
    kind: 'health_context_period' as const,
    version: 1 as const,
    topic: 'measurements' as const,
    window: typedHeartRateCategory
      ? { ...measurementPeriodWindow, typedHeartRateCategory }
      : measurementPeriodWindow,
  };
  const report = await readHealthContextReport(f.db, scope.window, [
    scope.topic,
  ]);
  const revision = healthContextRevision(scope, report);
  return {
    kind: 'health_context_period' as const,
    reference: {
      sourceKind: 'personal_record' as const,
      sourceId: 'hc-1',
      sourceRevision: revision,
      evidenceId: 'hc-1',
      evidenceRevision: revision,
      locator: scope,
      effectiveTime: null,
      reviewState: 'unknown' as const,
    },
    scope,
    revision,
    deletionGeneration: report.deletionGeneration,
    ...(measurementKinds !== undefined ? { measurementKinds } : {}),
  };
}

export const measurementKindCases = [
  {
    label: 'heart_rate',
    target: makeMeasurementObservation(
      'hr-1',
      'heart_rate',
      72,
      'count/min',
      'healthkit',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    editedAmount: 78,
  },
  {
    label: 'ordinary_average heart rate',
    target: makeMeasurementObservation(
      'hr-1',
      'heart_rate',
      72,
      'count/min',
      'healthkit',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    typedCategory: 'ordinary_average' as const,
    editedAmount: 79,
  },
  {
    label: 'resting_heart_rate',
    target: makeMeasurementObservation(
      'healthkit:restingHeartRate:rhr-1',
      'resting_heart_rate',
      60,
      'count/min',
      'healthkit',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    typedCategory: 'resting_heart_rate' as const,
    editedAmount: 64,
  },
  {
    label: 'walking_heart_rate_average',
    target: makeMeasurementObservation(
      'healthkit:walkingHeartRateAverage:whr-1',
      'walking_heart_rate_average',
      98,
      'count/min',
      'healthkit',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    typedCategory: 'walking_heart_rate_average' as const,
    editedAmount: 103,
  },
  {
    label: 'body_mass (weight alias)',
    target: makeMeasurementObservation('mass-1', 'weight', 65, 'kg'),
    other: makeMeasurementObservation('hr-1', 'heart_rate', 72, 'count/min'),
    editedAmount: 66.5,
  },
  {
    label: 'blood pressure systolic',
    target: makeMeasurementObservation(
      'bp-sys-1',
      'blood_pressure_systolic',
      120,
      'mmHg',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    editedAmount: 128,
  },
  {
    label: 'blood pressure diastolic',
    target: makeMeasurementObservation(
      'bp-dia-1',
      'blood_pressure_diastolic',
      80,
      'mmHg',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    editedAmount: 85,
  },
  {
    label: 'custom numeric measurement',
    target: makeMeasurementObservation(
      'ferritin-1',
      'serum_ferritin',
      42,
      'ng/mL',
    ),
    other: makeMeasurementObservation('mass-1', 'body_mass', 65, 'kg'),
    editedAmount: 55,
  },
];
