import { getNativeRecordingModule } from '../recording/recordingNativeModule';
import {
  activeLocalWork,
  LocalDataClearRefused,
} from './localDataClearActivity';

/** Refuses while something runs that a clear would break. Only reads: the
 * running work never notices. Returns the ID of a take that is stopped but
 * not saved yet, because it has no record in the database. */
export async function admitLocalDataClear(): Promise<readonly string[]> {
  const active = activeLocalWork();
  if (active) throw new LocalDataClearRefused(active);
  const recording = await getNativeRecordingModule()?.getState();
  if (recording && !['idle', 'completed'].includes(recording.status))
    throw new LocalDataClearRefused('recording');
  // A start can begin while the recorder answers.
  const began = activeLocalWork();
  if (began) throw new LocalDataClearRefused(began);
  return recording?.id ? [recording.id] : [];
}
