import { AppState } from 'react-native';

type SelectionCommit = 'widgets' | 'metrics';
const widgetSelectionListeners = new Set<(commit: SelectionCommit) => void>();

/** The parked dashboard invalidates on a committed edit, independently of navigation. */
export function subscribeOverviewWidgetSelection(
  listener: () => void,
  focused: boolean,
) {
  const onCommit = (commit: SelectionCommit) => {
    // A metrics-only save under a visible chart is handled by its existing
    // save and workout proof. A covered chart must invalidate on the commit.
    if (commit === 'widgets' || !focused || AppState.currentState !== 'active')
      listener();
  };
  widgetSelectionListeners.add(onCommit);
  return () => {
    widgetSelectionListeners.delete(onCommit);
  };
}

export function notifyOverviewWidgetSelectionChanged(
  commit: SelectionCommit = 'widgets',
) {
  for (const listener of widgetSelectionListeners) listener(commit);
}
