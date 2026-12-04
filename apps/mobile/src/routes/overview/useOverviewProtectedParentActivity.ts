import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import { captureOverviewForegroundOffset } from './overviewForegroundReadPolicy';
import { retireCoveredOverviewRead } from './useOverviewPendingTabRead';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewProtectedParentActivityInput } from './overviewProtectedParentActivityInput';
/** Reconcile foreground signals without rereading a settled owned panel. */
export function useOverviewProtectedParentActivity(
  input: OverviewProtectedParentActivityInput,
) {
  const {
    focused,
    loadGeneration,
    activeRead,
    hasSnapshot,
    deferredRead,
    interruptedWorkout,
    retry,
    clearSnapshot,
    setProtectedDataLocked,
    startupProtection,
  } = input;
  const position = useNavigationRouteScrollPosition();
  const presentationFocused = useRef(focused);
  presentationFocused.current = focused;
  const locked = useRef(input.protectedDataLocked);
  locked.current = input.protectedDataLocked;
  useEffect(() => {
    const native = conversationExecutionNative();
    let sawLock = locked.current;
    let resumed = false;
    let mounted = true;
    let phaseRevision = 0;
    let offset: ReturnType<typeof captureOverviewForegroundOffset>;
    const foreground = () =>
      AppState.currentState === 'active' &&
      (native?.currentPhase?.() ?? 'active') === 'active';
    const takeStartupWake = () =>
      focused &&
      presentationFocused.current &&
      !sawLock &&
      foreground() &&
      startupProtection.takeWake(loadGeneration.current);
    const phaseChanged = (phase: string) => {
      if (!presentationFocused.current)
        return retireCoveredOverviewRead(phase, activeRead.current, retry);
      if (!focused || sawLock) return;
      if (phase === 'inactive' || phase === 'background') {
        resumed = false;
        phaseRevision++;
        if (hasSnapshot.current)
          offset ??= captureOverviewForegroundOffset(
            position,
            loadGeneration.current,
          );
        // Only a read that has yet to publish needs to resume.
        if (!interruptedWorkout.current?.pause() && activeRead.current) {
          deferredRead.current ??= 0;
          activeRead.current.abort();
          activeRead.current = undefined;
        }
      } else if (phase === 'active' && !resumed && foreground()) {
        if (deferredRead.current !== undefined || takeStartupWake()) {
          resumed = true;
          offset = undefined;
          retry();
        } else if (interruptedWorkout.current?.resume()) {
          resumed = true;
          offset = undefined;
        } else if (offset) {
          const saved = offset;
          const revision = phaseRevision;
          offset = undefined;
          saved.restore(
            () =>
              mounted &&
              presentationFocused.current &&
              !sawLock &&
              foreground() &&
              phaseRevision === revision &&
              loadGeneration.current === saved.generation,
          );
        }
      }
    };
    const discardProtectedState = () => {
      offset = undefined;
      phaseRevision++;
      startupProtection.clear();
      loadGeneration.current++;
      clearSnapshot();
    };
    const app = AppState.addEventListener('change', phaseChanged);
    const unsubscribe = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (event.kind === 'phase' || event.kind === 'foreground') {
            phaseChanged(native.currentPhase?.() ?? 'unknown');
          } else if (event.kind === 'overview-scene-retired') {
            resumed = false;
            deferredRead.current ??= 0;
            discardProtectedState();
          } else if (event.kind === 'protectedData') {
            if (!event.available) {
              sawLock = true;
              discardProtectedState();
            } else if (sawLock) {
              sawLock = false;
              retry();
            } else {
              startupProtection.noteAvailable(loadGeneration.current);
              if (takeStartupWake()) retry();
            }
            setProtectedDataLocked(!event.available);
          }
        })
      : undefined;
    return () => {
      mounted = false;
      app.remove();
      unsubscribe?.();
    };
  }, [
    focused,
    loadGeneration,
    activeRead,
    hasSnapshot,
    deferredRead,
    interruptedWorkout,
    retry,
    clearSnapshot,
    setProtectedDataLocked,
    startupProtection,
    position,
  ]);
}
