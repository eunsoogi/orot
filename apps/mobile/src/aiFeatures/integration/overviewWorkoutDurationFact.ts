import type { readSelectedOverviewWorkoutDurationEvidence } from '../../routes/overview/selectedOverviewWorkoutDurationEvidence';
import {
  decodeExactOverviewMetricReceipt,
  prepareOverviewObservationGroup,
  restoreOverviewMetricFact,
  type OverviewFactInput,
} from './overviewMetricFactBuilder';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>>
>;
type Input = OverviewFactInput<Source>;
const kind = 'overview_workout_duration';

export function decodeOverviewWorkoutDurationReceipt(value: unknown) {
  return decodeExactOverviewMetricReceipt(value, kind);
}

export function prepareOverviewWorkoutDurationFact(
  input: Input & { asOf: Date },
) {
  return prepareOverviewObservationGroup(input, kind);
}

export function restoreOverviewWorkoutDurationFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  return restoreOverviewMetricFact(
    value,
    input,
    decodeOverviewWorkoutDurationReceipt,
    prepareOverviewWorkoutDurationFact,
  );
}
