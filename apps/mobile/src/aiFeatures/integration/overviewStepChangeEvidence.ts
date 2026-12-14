import type { createProtectedOverviewStepSource } from './protectedOverviewStepSource';
import {
  boundedOverviewObservations,
  createOverviewMetricEvidence,
  type RestoreOverviewMetricSource,
} from './overviewMetricEvidenceBuilder';
import {
  decodeOverviewStepChangeReceipt,
  isOverviewComparisonKind,
  type prepareOverviewStepChangeFact,
} from './overviewStepChangeFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewStepChangeFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewStepChangeReceipt>>;
export type RestoreOverviewStepChangeSource = RestoreOverviewMetricSource<
  Receipt,
  Prepared
>;

export interface OverviewMetricLocalData {
  readonly readOverviewWorkoutHeartRateSource?: ReturnType<
    typeof import('./protectedOverviewWorkoutHeartRateSource').createProtectedOverviewWorkoutHeartRateSource
  >;
  readonly readOverviewHeartRateSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewHeartRateSource'];
  readonly restoreOverviewHeartRateSource?: import('./overviewHeartRateEvidence').RestoreOverviewHeartRateSource;
  readonly readOverviewWorkoutDurationSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewWorkoutDurationSource'];
  readonly restoreOverviewWorkoutDurationSource?: import('./overviewWorkoutDurationEvidence').RestoreOverviewWorkoutDurationSource;
  readonly readOverviewSleepEpisodeSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewSleepEpisodeSource'];
  readonly restoreOverviewSleepEpisodeSource?: import('./overviewSleepEpisodeEvidence').RestoreOverviewSleepEpisodeSource;
  readonly readOverviewBodyMassSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewBodyMassSource'];
  readonly restoreOverviewBodyMassSource?: import('./overviewBodyMassEvidence').RestoreOverviewBodyMassSource;
  readonly readOverviewStepChangeSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewStepChangeSource'];
  readonly restoreOverviewStepChangeSource?: RestoreOverviewStepChangeSource;
}

function comparisonPrefix(receipt: Receipt) {
  return receipt.kind.replaceAll('_', '-') + ':';
}

function comparisonUnit(receipt: Receipt) {
  return {
    overview_steps_comparison: 'count',
    overview_body_mass_comparison: 'kg',
    overview_workout_duration_comparison: 'min',
    overview_sleep_comparison: 'min',
    overview_heart_rate_comparison: 'count/min',
    overview_blood_pressure_comparison: 'mmHg',
  }[receipt.kind];
}

const evidence = createOverviewMetricEvidence<Receipt, Prepared>({
  decode: decodeOverviewStepChangeReceipt,
  isKind: isOverviewComparisonKind,
  prefix: comparisonPrefix,
  unit: comparisonUnit,
  label: retained =>
    retained.kind === 'overview_steps_comparison'
      ? 'overview_step_change'
      : retained.kind,
  validRecords: ({ reference, records }) =>
    boundedOverviewObservations(
      records,
      decodeOverviewStepChangeReceipt(reference.locator)?.kind ===
        'overview_sleep_comparison'
        ? 1
        : 2,
      4096,
    ),
});

export const overviewStepChangeLocator = evidence.locator;
export const validOverviewStepChangeSource = evidence.validSource;
export const overviewStepChangeContent = evidence.content;
export const registerOverviewStepChangeEvidence = evidence.register;
export const restoreOverviewStepChangeEvidence = evidence.restore;
export const validOverviewComparisonReference = evidence.validReference;
