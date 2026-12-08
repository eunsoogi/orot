/** Home widget identities. Keep storage-facing IDs stable; append new IDs. */
export const overviewMetrics = [
  'sleep',
  'heartRate',
  'bodyMass',
  'steps',
  'workouts',
  'restingHeartRate',
  'walkingHeartRate',
  'bloodPressure',
] as const;
export type OverviewMetric = (typeof overviewMetrics)[number];
export const overviewMetricChoices = [
  'sleep',
  'heartRate',
  'bodyMass',
  'steps',
  'workouts',
  'bloodPressure',
] as const;
export type OverviewMetricChoice = OverviewMetric | 'workoutHeartRate';
export const overviewArtifactChoices = [
  'possibilities',
  'health-summary',
] as const;
export type OverviewArtifactChoice = (typeof overviewArtifactChoices)[number];
export type OverviewWidgetChoice =
  OverviewMetricChoice | OverviewArtifactChoice;
export const overviewWidgetChoices = [
  ...overviewMetricChoices,
  ...overviewArtifactChoices,
];

export function isOverviewArtifactChoice(
  value: OverviewWidgetChoice,
): value is OverviewArtifactChoice {
  return value === 'possibilities' || value === 'health-summary';
}

/** A stored selection can come from a newer app version (for example, a
 * device backup restored before the app update). Keep only IDs this version
 * knows, in their stored order, so an unknown widget never fails Home. */
export function retainKnownOverviewIds<T extends string>(
  value: readonly unknown[],
  known: readonly T[],
): T[] {
  const result: T[] = [];
  for (const item of value)
    if (known.includes(item as T) && !result.includes(item as T))
      result.push(item as T);
  return result;
}
