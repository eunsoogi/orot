import type { RecordRepository } from '@orot/storage';

type Listener = (owner: RecordRepository, sourceId: string) => void;
const listeners = new Set<Listener>();

/** Tell retained saved libraries which source can no longer be displayed. */
export function notifySavedRecordingDetailDeleted(
  owner: RecordRepository,
  sourceId: string,
): void {
  for (const listener of listeners) {
    try {
      listener(owner, sourceId);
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
