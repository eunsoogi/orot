import { retireCoveredOverviewRead } from './useOverviewPendingTabRead';
import {
  resumeUnavailableWorkout,
  restoreOverviewWorkoutProof,
} from './restoreOverviewWorkoutProof';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewProtectedParentActivityInput } from './overviewProtectedParentActivityInput';
import {
  captureOverviewForegroundOffset,
  createOverviewForegroundRecovery,
} from './overviewForegroundReadPolicy';
/** Reconcile both foreground signals. A settled panel reuses unchanged data;
 * only unfinished or invalidated work can request a fresh protected read. */
export function useOverviewProtectedParentActivity(
  input: OverviewProtectedParentActivityInput,
) {
  const {
    focused,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    interruptedWorkout,
    retry,
    clearSnapshot,
    retireWorkout,
    publishWorkout,
    readOrdinary,
    reportUnavailable,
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
    let parked = false;
    let wentToBackground = false;
    let phaseRevision = 0;
    let mounted = true;
    let offset: ReturnType<typeof captureOverviewForegroundOffset>;
    const recovery = createOverviewForegroundRecovery();
    const foreground = () =>
      AppState.currentState === 'active' &&
      (native?.currentPhase?.() ?? 'active') === 'active';
    const restoreOffset = (ownerCurrent: () => boolean) => {
      const saved = offset;
      offset = undefined;
      const revision = phaseRevision;
      saved?.restore(
        () =>
          mounted &&
          presentationFocused.current &&
          !sawLock &&
          foreground() &&
          revision === phaseRevision &&
          saved.generation === loadGeneration.current &&
          ownerCurrent(),
      );
    };
    const markResumed = () => {
      resumed = true;
      parked = false;
    };
    const phaseChanged = (phase: string) => {
      if (!presentationFocused.current)
        return retireCoveredOverviewRead(phase, activeRead.current, retry);
      if (!focused || sawLock) return;
      const receipt = heartReceipt.current;
      if (phase === 'inactive' || phase === 'background') {
        const canPark =
          receipt?.revalidate ?? receipt?.recoverWorkoutOnForeground;
        if (canPark)
          offset ??= captureOverviewForegroundOffset(
            position,
            loadGeneration.current,
          );
        resumed = false;
        if (phase === 'background') wentToBackground = true;
        recovery.pause();
        phaseRevision++;
        parked = true;
        if (!interruptedWorkout.current?.pause() && activeRead.current) {
          deferredRead.current ??= 0;
          activeRead.current.abort();
          activeRead.current = undefined;
        }
      } else if (phase === 'active' && !resumed && foreground()) {
        const fromBackground = wentToBackground;
        wentToBackground = false;
        const generation = loadGeneration.current;
        const revision = phaseRevision;
        if (deferredRead.current !== undefined) {
          offset = undefined;
          recovery.clear();
          markResumed();
          retry();
        } else if (interruptedWorkout.current?.resume() || recovery.resume()) {
          markResumed();
        } else if (fromBackground && receipt?.recoverWorkoutOnForeground) {
          markResumed();
          resumeUnavailableWorkout(
            receipt,
            owner =>
              mounted &&
              !sawLock &&
              generation === loadGeneration.current &&
              revision === phaseRevision &&
              owner === heartReceipt.current &&
              foreground(),
            publishWorkout,
            restoreOffset,
          );
        } else if (parked && receipt?.revalidate) {
          markResumed();
          const stillOwned = () =>
            mounted && generation === loadGeneration.current && !sawLock;
          const finish = (
            verdict: Awaited<
              ReturnType<NonNullable<typeof receipt.revalidate>>
            >,
          ) => {
            if (
              receipt !== heartReceipt.current ||
              !stillOwned() ||
              revision !== phaseRevision ||
              !foreground()
            )
              return;
            if (verdict === 'unchanged') {
              restoreOffset(
                () =>
                  receipt === heartReceipt.current &&
                  receipt.recoveryOwnerCurrent?.() === true,
              );
              return;
            }
            if (
              verdict !== 'unavailable' ||
              receipt.recoveryOwnerCurrent?.() !== true
            ) {
              offset = undefined;
              clearSnapshot();
              if (verdict === 'changed') retry();
              return;
            }
            retireWorkout(true);
            const current = () =>
              stillOwned() &&
              foreground() &&
              receipt.recoveryOwnerCurrent?.() === true;
            recovery.request({
              current,
              async confirm(signal) {
                const accepted = await readOrdinary(signal, current);
                if (
                  !signal.aborted &&
                  stillOwned() &&
                  foreground() &&
                  receipt.recoveryOwnerCurrent?.() !== true
                )
                  clearSnapshot();
                return accepted;
              },
              reject: () => clearSnapshot(false, true),
              accept() {
                restoreOffset(current);
                restoreOverviewWorkoutProof(receipt, {
                  current: () =>
                    current() &&
                    revision === phaseRevision &&
                    receipt === heartReceipt.current,
                  publish: publishWorkout,
                  retire: retireWorkout,
                  sourceChanged: retry,
                });
              },
              reportUnavailable() {
                offset = undefined;
                retireWorkout();
                reportUnavailable();
              },
            });
          };
          receipt.revalidate().then(finish, () => finish('unavailable'));
        } else offset = undefined;
      }
    };
    const app = AppState.addEventListener('change', phaseChanged);
    const unsubscribe = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (event.kind === 'phase' || event.kind === 'foreground') {
            phaseChanged(native.currentPhase?.() ?? 'unknown');
          } else if (event.kind === 'protectedData') {
            if (!event.available) {
              sawLock = true;
              offset = undefined;
              recovery.clear();
              loadGeneration.current++;
              clearSnapshot();
            } else if (sawLock) {
              sawLock = false;
              retry();
            } else if (focused && foreground()) {
              const pending = startupProtection.current;
              if (
                !pending.woke &&
                pending.generation === loadGeneration.current
              ) {
                // Unlock is only a wake. The replacement rechecks protection and ownership.
                pending.woke = true;
                retry();
              }
            }
            setProtectedDataLocked(!event.available);
          }
        })
      : undefined;
    return () => {
      mounted = false;
      recovery.clear();
      app.remove();
      unsubscribe?.();
    };
  }, [
    focused,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    interruptedWorkout,
    retry,
    clearSnapshot,
    retireWorkout,
    publishWorkout,
    readOrdinary,
    reportUnavailable,
    setProtectedDataLocked,
    position,
    startupProtection,
  ]);
}
