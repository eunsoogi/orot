import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from './nativeProtectedData';

/** Whether the device says that protected data cannot be read now. A screen
 * asks before a read that it starts by itself. An unknown answer is no lock, so
 * a screen cannot wait for an unlock that never comes. */
export async function displayReadLocked() {
  const protection = createNativeProtectedDataWitness();
  if (!protection) return false;
  // An unlock that arrives before the answer makes the answer outdated, and no
  // later event would start the read again.
  let unlocked = false;
  const stop = protection.subscribeToLoss(
    () => {
      unlocked = false;
    },
    () => {
      unlocked = true;
    },
  );
  try {
    return (await protection.readAvailability()) === false && !unlocked;
  } finally {
    stop();
  }
}

/** Why a read gave no result. `waiting`: the device is locked or the app is not
 * in front, and `onReadable` reads again. `again`: that happened and ended while
 * the read ran, so its event is over and the screen reads again now. `failed`:
 * neither happened, and the screen shows its failure text. */
export type UnreadReason = 'waiting' | 'again' | 'failed';

/** The reads that one screen starts by itself. A lock says nothing about the
 * saved content, and iOS gives no proof of access to an app that is not in
 * front, so a failure that met either one is no failure of the content. Every
 * new read counts from its own start, so only another lock or departure can
 * make it read once more. */
export function createDisplayReads() {
  let changes = 0;
  return {
    /** Call when a read starts, and ask the result when that read failed. */
    begin() {
      const before = changes;
      const changed = () => changes !== before;
      return {
        changed,
        async reason(): Promise<UnreadReason> {
          const phase = AppState.currentState;
          const away = phase === 'inactive' || phase === 'background';
          if (away || (await displayReadLocked())) return 'waiting';
          return changed() ? 'again' : 'failed';
        },
      };
    },
    /** Tells the screen when saved content may be readable again: after an
     * unlock and after a return to the app. The screen reads only what it does
     * not show yet; unlike `pendingPresentationRead`, a failed read is not its
     * last one, and leaving the app does not restart a read that still runs. */
    onReadable(readAgain: () => void) {
      const stop = createNativeProtectedDataWitness()?.subscribeToLoss(
        () => {
          changes += 1;
        },
        () => {
          changes += 1;
          readAgain();
        },
      );
      const phase = subscribeToAppStateChanges(next => {
        changes += 1;
        if (next === 'active') readAgain();
      });
      return () => {
        stop?.();
        phase.remove();
      };
    },
  };
}
