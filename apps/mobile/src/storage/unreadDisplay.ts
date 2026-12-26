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

/** Whether a read that just failed stays unfinished without a failure text. A
 * lock says nothing about the saved content, and iOS gives no proof of access
 * to an app that is not in front. `onDisplayReadable` then reads again. */
export async function displayReadInterrupted() {
  const phase = AppState.currentState;
  return (
    phase === 'inactive' ||
    phase === 'background' ||
    (await displayReadLocked())
  );
}

/** Tells a screen when saved content may be readable again: after an unlock and
 * after a return to the app. The screen reads only what it does not show yet;
 * unlike `pendingPresentationRead`, a failed read is not its last one, and
 * leaving the app does not restart a read that is still running. */
export function onDisplayReadable(readAgain: () => void) {
  const stop = createNativeProtectedDataWitness()?.subscribeToLoss(
    () => {},
    readAgain,
  );
  const phase = subscribeToAppStateChanges(next => {
    if (next === 'active') readAgain();
  });
  return () => {
    stop?.();
    phase.remove();
  };
}
