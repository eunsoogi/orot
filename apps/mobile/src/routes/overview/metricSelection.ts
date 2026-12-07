import type { RecordRepository } from '@orot/storage';

import { notifyOverviewWidgetSelectionChanged } from './overviewWidgetSelectionEvents';
import {
  isOverviewArtifactChoice,
  overviewArtifactChoices,
  overviewMetrics,
  overviewWidgetChoices,
  retainKnownOverviewIds,
  type OverviewMetric,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
} from './overviewMetricIds';

export * from './overviewMetricIds';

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

/** Read path only. A backup restored before an app update can hold IDs from a
 * newer version: drop unknown or repeated IDs instead of failing Home, and use
 * the defaults if too few remain. Saving stays strict. */
export function readStoredOverviewMetricSelection(
  value: unknown,
): OverviewMetricChoice[] {
  if (!Array.isArray(value)) throw new Error('Invalid Home metric selection.');
  const selection = coalesceOverviewHeartSelection(
    retainKnownOverviewIds(value, [...overviewMetrics, 'workoutHeartRate']),
  );
  return canSaveOverviewMetricSelection(selection)
    ? selection
    : [...defaultOverviewMetrics];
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
    ? readStoredOverviewMetricSelection(JSON.parse(checkpoint.value))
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
  notifyOverviewWidgetSelectionChanged('metrics');
}
export function canSaveOverviewWidgetSelection(
  selection: readonly OverviewWidgetChoice[],
) {
  return canSaveOverviewMetricSelection(
    selection.filter(choice => !isOverviewArtifactChoice(choice)),
  );
}

export const widgetSelectionKey = 'home:widget-selection:v1';

function decodeOverviewWidgetSelection(
  value: unknown,
  stored = false,
): OverviewWidgetChoice[] {
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('widgets' in value) ||
    Object.keys(value).length !== 2
  )
    throw new Error('Invalid Home widget selection.');
  // Like the metric list, a stored sidecar may name a newer version's widget.
  const widgets =
    stored && Array.isArray(value.widgets)
      ? retainKnownOverviewIds(value.widgets, overviewWidgetChoices)
      : value.widgets;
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
    widgets = decodeOverviewWidgetSelection(JSON.parse(checkpoint.value), true);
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
  notifyOverviewWidgetSelectionChanged();
}
