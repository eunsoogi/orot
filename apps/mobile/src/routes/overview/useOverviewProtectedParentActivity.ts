import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import { captureOverviewForegroundOffset } from './overviewForegroundReadPolicy';
import { retireCoveredOverviewRead } from './useOverviewPendingTabRead';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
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
    startupProtection,
  } = input;
  const position = useNavigationRouteScrollPosition();
  const presentationFocused = useRef(focused);
  presentationFocused.current = focused;
  useEffect(() => {
    const native = conversationExecutionNative();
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
      foreground() &&
      startupProtection.takeWake(loadGeneration.current);
    const phaseChanged = (phase: string) => {
      if (!presentationFocused.current)
        return retireCoveredOverviewRead(phase, activeRead.current, retry);
      if (!focused) return;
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
              foreground() &&
              phaseRevision === revision &&
              loadGeneration.current === saved.generation,
          );
        }
      }
    };
    const app = subscribeToAppStateChanges(phaseChanged);
    const unsubscribe = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (event.kind === 'phase' || event.kind === 'foreground') {
            phaseChanged(native.currentPhase?.() ?? 'unknown');
          } else if (
            event.kind === 'protectedData' &&
            event.available &&
            !hasSnapshot.current
          ) {
            startupProtection.noteAvailable(loadGeneration.current);
            if (takeStartupWake()) retry();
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
    startupProtection,
    position,
  ]);
}
