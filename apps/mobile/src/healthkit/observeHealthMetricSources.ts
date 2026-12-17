import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from "../storage/localDataClearEvents";

/** Observe durable source changes, not app foreground / screen appearance. */
export function observeHealthMetricSources(input: {
  clear: () => void;
  remove: (ids?: ReadonlySet<string>) => void;
}) {
  const clear = subscribeLocalDataClear(input.clear);
  const remove = subscribeLocalSourceDeletion((_origin, ids) =>
    input.remove(ids),
  );
  return () => {
    clear();
    remove();
  };
}

const directCategory = new Map<string, string>([
  ["heart_rate", "heart_rate"],
  ["resting_heart_rate", "resting_heart_rate"],
  ["walking_heart_rate_average", "walking_heart_rate_average"],
  ["step_count", "steps"],
  ["body_mass", "body_mass"],
  ["workout_duration", "workouts"],
  ["HKCategoryTypeIdentifierSleepAnalysis", "sleep"],
]);

/** Known different observation families cannot affect this chart. Unknown
 * IDs/concepts still retire the snapshot; a write can change category. */
export function canAffectHealthMetric(
  ids: ReadonlySet<string> | undefined,
  category: string,
) {
  const facts = sourceDeletionDetailsInDispatch()?.records;
  if (!ids || !facts) return true;
  return [...ids].some((id) => {
    const record = facts.get(id);
    if (!record) return true;
    return [record, ...(record.later ?? [])].some((entry) => {
      if (entry.kind !== "health_observation") return false;
      const related = entry.concept && directCategory.get(entry.concept);
      return !related || related === category;
    });
  });
}
