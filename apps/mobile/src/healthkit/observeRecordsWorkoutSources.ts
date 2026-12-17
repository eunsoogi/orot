import { observeHealthMetricSources } from "./observeHealthMetricSources";
import { isUnrelatedRecordsWorkoutDeletion } from "./recordsWorkoutMonthScope";
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from "./workoutImportEvents";

/** Translate only admitted workout source changes into chart invalidation. */
export function observeRecordsWorkoutSources(input: {
  clear: () => void;
  reload: (cause: "sourceCommit" | "sourceOwnerInvalid") => void;
}) {
  const sources = observeHealthMetricSources({
    clear: input.clear,
    remove: (ids) => {
      if (!isUnrelatedRecordsWorkoutDeletion(ids))
        input.reload("sourceOwnerInvalid");
    },
  });
  const commit = () => input.reload("sourceCommit");
  const workouts = subscribeWorkoutImportCommitted(commit);
  const heart = subscribeOverviewHeartRateImportCommitted(commit);
  return () => {
    sources();
    workouts();
    heart();
  };
}
