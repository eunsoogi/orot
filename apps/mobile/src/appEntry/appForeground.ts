import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

type Listener = (status: AppStateStatus) => void;
type Subscription = { remove(): void };
/**
 * Preserve RN's registration and in-flight event order during migration.
 * Callers keep their native events, current-state reads and first-run policy.
 */
export function subscribeToAppStateChanges(listener: Listener): Subscription {
  return AppState.addEventListener('change', listener);
}

/** The OS asks for memory back. This is not a phase change and never clears displayed content. */
export function subscribeToMemoryWarnings(listener: () => void): Subscription {
  return AppState.addEventListener('memoryWarning', listener);
}

function subscribeForeground(notify: () => void) {
  const sub = subscribeToAppStateChanges(notify);
  return () => sub.remove();
}

function isForeground() {
  return AppState.currentState === 'active';
}

/** Actual OS visibility, not the startup work gate in useAppRuntimeActive. */
export function useAppForeground(): boolean {
  return useSyncExternalStore(subscribeForeground, isForeground, isForeground);
}

/** Run only on a native edge; inactive and background are both outside foreground. */
export function useAppForegroundTransitions(
  onEnter: () => void,
  onLeave?: () => void,
) {
  const onTransition = useEffectEvent((active: boolean) => {
    if (active) onEnter();
    else onLeave?.();
  });
  useEffect(() => {
    let prior = AppState.currentState == null ? undefined : isForeground();
    const sub = subscribeToAppStateChanges(status => {
      const active = status === 'active';
      const changed = prior !== undefined && prior !== active;
      prior = active;
      if (changed) onTransition(active);
    });
    return () => sub.remove();
  }, []);
}

// Synthetic comparison input 2.
