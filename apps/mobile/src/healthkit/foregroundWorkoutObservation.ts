import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { healthKitAutoSyncCheckpointKey } from './autoSyncCheckpoint';
import {
  createWorkoutCommitAuthority,
  loadWorkoutObservationStorage,
  syncObservedWorkoutChanges,
} from './workoutAnchoredObservation';
import { createWorkoutObservationOwner } from './workoutObservationOwner';
import { healthKit, workoutChangeBridge } from './nativeBridge';

const selectionListeners = new Set<() => void>();

/** Durable Settings selection and the foreground watcher share this retirement. */
export function notifyWorkoutObservationSelectionCommitted() {
  for (const listener of selectionListeners) listener();
}

/** Foreground only; no feature queries or observer registration before opt-in. */
export function observeForegroundWorkoutChanges() {
  const bridge = workoutChangeBridge();
  const protection = bridge ? createNativeProtectedDataWitness() : null;
  if (!bridge || !protection) return () => {};
  const key = healthKitAutoSyncCheckpointKey('workouts');
  const commitAuthority = createWorkoutCommitAuthority();
  let selection:
    | {
        ownsDatabase(): boolean;
        enabled: boolean;
        sync: (isCurrent: () => boolean) => Promise<unknown>;
      }
    | undefined;
  const owner = createWorkoutObservationOwner({
    foreground: protection.isForeground,
    notify: bridge.subscribe,
    setNative: bridge.setEnabled,
    async open(current) {
      if (selection?.ownsDatabase())
        return selection.enabled ? selection : null;
      if (!(await protection.confirmAvailable()) || !current()) return null;
      const {
        openLocalStorage,
        openLocalAgentMemoryDatabase,
        isCurrentLocalAgentMemoryDatabase,
      } = await loadWorkoutObservationStorage();
      const repository = await openLocalStorage();
      const database = await openLocalAgentMemoryDatabase();
      const ownsDatabase = () => isCurrentLocalAgentMemoryDatabase(database);
      const enabled =
        (await repository.getSyncCheckpoint(key))?.value === 'requested';
      if (!ownsDatabase() || !current()) return null;
      selection = {
        ownsDatabase,
        enabled,
        sync: isCurrent =>
          syncObservedWorkoutChanges({
            repository,
            healthKit: { querySampleChanges: healthKit.querySampleChanges },
            confirmProtected: protection.confirmAvailable,
            current: () => isCurrent() && ownsDatabase(),
            committedWorkoutOwnerCurrent: commitAuthority.capture(ownsDatabase),
            now: () => new Date().toISOString(),
          }),
      };
      return enabled ? selection : null;
    },
  });
  const refresh = () => owner.refresh().catch(() => owner.retire());
  const selectionChanged = () => {
    commitAuthority.retire();
    selection = undefined;
    refresh();
  };
  selectionListeners.add(selectionChanged);
  let phaseNow = AppState.currentState;
  const phase = subscribeToAppStateChanges(state => {
    if (state === phaseNow) return;
    phaseNow = state;
    if (state === 'active') refresh();
    else owner.retire();
  });
  // A scene return can keep a committed mutation; actual protection loss
  // retires its independent data authority even if the DB facade is unchanged.
  const lost = protection.subscribeToLoss(() => {
    commitAuthority.retire();
    owner.retire();
  }, false);
  const clear = subscribeLocalDataClear(() => {
    selection = undefined;
    commitAuthority.retire();
    owner.retire();
  });
  refresh();
  return () => {
    selectionListeners.delete(selectionChanged);
    phase.remove();
    lost();
    clear();
    commitAuthority.retire();
    owner.dispose();
  };
}
