const widgetSelectionListeners = new Set<() => void>();

/** The parked dashboard invalidates on a committed edit, independently of navigation. */
export function subscribeOverviewWidgetSelection(listener: () => void) {
  widgetSelectionListeners.add(listener);
  return () => {
    widgetSelectionListeners.delete(listener);
  };
}

export function notifyOverviewWidgetSelectionChanged() {
  for (const listener of widgetSelectionListeners) listener();
}
