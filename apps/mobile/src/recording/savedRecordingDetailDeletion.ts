type Listener = (sourceId: string) => void;
const listeners = new Set<Listener>();

/** Tell retained saved libraries which source can no longer be displayed. */
export function notifySavedRecordingDetailDeleted(sourceId: string): void {
  for (const listener of listeners) {
    try {
      listener(sourceId);
    } catch {
      // A presentation observer cannot undo a settled deletion.
    }
  }
}

export function subscribeSavedRecordingDetailDeleted(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
