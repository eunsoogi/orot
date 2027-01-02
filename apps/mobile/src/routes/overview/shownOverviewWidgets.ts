import {
  appendDefaultOverviewArtifacts,
  coalesceOverviewHeartSelection,
  type OverviewMetricChoice,
  type OverviewWidgetChoice,
} from './metricSelection';

/** The stored widget order, or the default one of an older selection. */
export function shownOverviewWidgets(stored: {
  readonly selection: readonly OverviewMetricChoice[];
  readonly widgets?: readonly OverviewWidgetChoice[];
}) {
  return (
    stored.widgets ??
    appendDefaultOverviewArtifacts(
      coalesceOverviewHeartSelection(stored.selection),
    )
  );
}
