import type { RecordRepository } from '@orot/storage';

const widgetSelectionListeners = new Set<() => void>();

/** The parked dashboard invalidates on a committed edit, independently of navigation. */
export function subscribeOverviewWidgetSelection(listener: () => void) {
  widgetSelectionListeners.add(listener);
  return () => {
    widgetSelectionListeners.delete(listener);
  };
}

export const overviewMetrics = [
  'sleep',
  'heartRate',
  'bodyMass',
  'steps',
  'workouts',
  'restingHeartRate',
  'walkingHeartRate',
] as const;
export type OverviewMetric = (typeof overviewMetrics)[number];
export const overviewMetricChoices = [
  'sleep',
  'heartRate',
  'bodyMass',
  'steps',
  'workouts',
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

export function appendDefaultOverviewArtifacts(
  selection: readonly OverviewMetricChoice[],
): OverviewWidgetChoice[] {
  return [...selection, ...overviewArtifactChoices];
}

export function coalesceOverviewHeartSelection(
  selection: readonly OverviewMetricChoice[],
): OverviewMetricChoice[] {
  const result: OverviewMetricChoice[] = [];
  for (const metric of selection) {
    const choice =
      metric === 'workoutHeartRate' || isOverviewHeartRate(metric)
        ? 'heartRate'
        : metric;
    if (!result.includes(choice)) result.push(choice);
  }
  return result;
}

export function canSaveOverviewMetricSelection(
  selection: readonly OverviewWidgetChoice[],
): boolean {
  return (
    selection.length >= minimumOverviewMetricCount ||
    (selection.length === 1 && selection[0] === 'heartRate')
  );
}

export function snapshotOverviewMetricSelection(
  selection: readonly OverviewMetricChoice[],
): OverviewMetric[] {
  return selection.flatMap(metric =>
    metric === 'heartRate'
      ? ['heartRate', 'restingHeartRate', 'walkingHeartRate']
      : metric === 'workoutHeartRate'
        ? []
        : [metric],
  );
}
export function isOverviewSnapshotMetric(
  metric: OverviewMetricChoice,
): metric is OverviewMetric {
  return metric !== 'workoutHeartRate';
}

export function isOverviewDerivedHeartRate(
  metric: OverviewMetric,
): metric is 'restingHeartRate' | 'walkingHeartRate' {
  return metric === 'restingHeartRate' || metric === 'walkingHeartRate';
}
export function isOverviewHeartRate(metric: OverviewMetric): boolean {
  return metric === 'heartRate' || isOverviewDerivedHeartRate(metric);
}
export const minimumOverviewMetricCount = 2;
// Keep the existing storage key so an upgrade preserves each user's selection.
export const metricSelectionKey = 'home:metric-selection:v1';
export const defaultOverviewMetrics: readonly OverviewMetric[] = [
  'sleep',
  'heartRate',
];

/** Selection is local presentation state, independent of HealthKit authorization and sync. */
export function validateOverviewMetricSelection(
  value: unknown,
): OverviewMetricChoice[] {
  if (
    !Array.isArray(value) ||
    !canSaveOverviewMetricSelection(value) ||
    value.some(
      metric =>
        metric !== 'workoutHeartRate' && !overviewMetrics.includes(metric),
    ) ||
    new Set(value).size !== value.length
  )
    throw new Error('Invalid Home metric selection.');
  return coalesceOverviewHeartSelection(value as OverviewMetricChoice[]);
}

export async function loadOverviewMetricSelection(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
): Promise<OverviewMetricChoice[]> {
  return (await loadOverviewMetricSelectionProof(repository)).selection;
}

export async function loadOverviewMetricSelectionProof(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
) {
  const checkpoint = await repository.getSyncCheckpoint(metricSelectionKey);
  const selection = checkpoint
    ? validateOverviewMetricSelection(JSON.parse(checkpoint.value))
    : [...defaultOverviewMetrics];
  return {
    selection,
    witness: checkpoint
      ? JSON.stringify([checkpoint.updatedAt, checkpoint.value])
      : null,
  };
}

export async function saveOverviewMetricSelection(
  repository: Pick<RecordRepository, 'transaction'>,
  selection: readonly OverviewMetricChoice[],
  now: () => string = () => new Date().toISOString(),
): Promise<void> {
  const valid = validateOverviewMetricSelection(selection);
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key: metricSelectionKey,
      value: JSON.stringify(valid),
      updatedAt: now(),
    }),
  );
}

export function canSaveOverviewWidgetSelection(
  selection: readonly OverviewWidgetChoice[],
) {
  return canSaveOverviewMetricSelection(
    selection.filter(choice => !isOverviewArtifactChoice(choice)),
  );
}

export const widgetSelectionKey = 'home:widget-selection:v1';

function decodeOverviewWidgetSelection(value: unknown): OverviewWidgetChoice[] {
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('widgets' in value) ||
    Object.keys(value).length !== 2
  )
    throw new Error('Invalid Home widget selection.');
  const widgets = value.widgets;
  if (
    !Array.isArray(widgets) ||
    !canSaveOverviewWidgetSelection(widgets) ||
    new Set(widgets).size !== widgets.length ||
    widgets.some(item => !overviewWidgetChoices.includes(item))
  )
    throw new Error('Invalid Home widget selection.');
  return [...widgets];
}

const sameOrder = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

/** Legacy metrics remain the source for protected measurement receipts. The
 * sidecar controls presentation only and preserves explicit report hiding. */
export async function loadStoredOverviewWidgetSelection(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
  selection: readonly OverviewMetricChoice[],
) {
  const checkpoint = await repository.getSyncCheckpoint(widgetSelectionKey);
  if (!checkpoint) return;
  let widgets: OverviewWidgetChoice[];
  try {
    widgets = decodeOverviewWidgetSelection(JSON.parse(checkpoint.value));
  } catch {
    // A malformed presentation-only preference must not hide health metrics
    // or fall back to showing reports whose visibility is unknown.
    return [...selection];
  }
  const metrics = widgets.filter(choice => !isOverviewArtifactChoice(choice));
  if (sameOrder(selection, metrics)) return widgets;
  // A still-supported metrics-only writer can change the underlying subset.
  // Retain explicitly visible reports but never resurrect a hidden one.
  return [...selection, ...widgets.filter(isOverviewArtifactChoice)];
}

export async function loadOverviewWidgetSelection(
  repository: Pick<RecordRepository, 'getSyncCheckpoint'>,
) {
  const { selection } = await loadOverviewMetricSelectionProof(repository);
  return (
    (await loadStoredOverviewWidgetSelection(repository, selection)) ??
    appendDefaultOverviewArtifacts(selection)
  );
}

export async function saveOverviewWidgetSelection(
  repository: Pick<RecordRepository, 'getSyncCheckpoint' | 'transaction'>,
  selection: readonly OverviewWidgetChoice[],
  now: () => string = () => new Date().toISOString(),
) {
  const widgets = decodeOverviewWidgetSelection({
    version: 1,
    widgets: selection,
  });
  const metrics = widgets.filter(choice => !isOverviewArtifactChoice(choice));
  const previous = await loadOverviewMetricSelection(repository);
  const updatedAt = now();
  await repository.transaction(async writer => {
    if (!sameOrder(previous, metrics))
      await writer.putSyncCheckpoint({
        key: metricSelectionKey,
        value: JSON.stringify(metrics),
        updatedAt,
      });
    await writer.putSyncCheckpoint({
      key: widgetSelectionKey,
      value: JSON.stringify({ version: 1, widgets }),
      updatedAt,
    });
  });
  for (const listener of widgetSelectionListeners) listener();
}
