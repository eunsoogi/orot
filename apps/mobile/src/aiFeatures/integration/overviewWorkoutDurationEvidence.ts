import {
  boundedOverviewObservations,
  createOverviewMetricEvidence,
  type RestoreOverviewMetricSource,
} from './overviewMetricEvidenceBuilder';
import {
  decodeOverviewWorkoutDurationReceipt,
  type prepareOverviewWorkoutDurationFact,
} from './overviewWorkoutDurationFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewWorkoutDurationFact>>
>;
type Receipt = NonNullable<
  ReturnType<typeof decodeOverviewWorkoutDurationReceipt>
>;
export type RestoreOverviewWorkoutDurationSource = RestoreOverviewMetricSource<
  Receipt,
  Prepared
>;

const evidence = createOverviewMetricEvidence<Receipt, Prepared>({
  decode: decodeOverviewWorkoutDurationReceipt,
  isKind: value => value === 'overview_workout_duration',
  prefix: () => 'overview-workout-duration:',
  unit: () => 'min',
  label: () => 'overview_workout_duration',
  validRecords: ({ records }) => boundedOverviewObservations(records, 1, 128),
});

export const overviewWorkoutDurationLocator = evidence.locator;
export const validOverviewWorkoutDurationSource = evidence.validSource;
export const validOverviewWorkoutDurationReference = evidence.validReference;
export const overviewWorkoutDurationContent = evidence.content;
export const registerOverviewWorkoutDurationEvidence = evidence.register;
export const restoreOverviewWorkoutDurationEvidence = evidence.restore;
