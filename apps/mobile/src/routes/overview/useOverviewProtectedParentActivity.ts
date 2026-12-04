import { retireCoveredOverviewRead } from './useOverviewPendingTabRead';
import {
  createWorkoutProofRecovery,
  resumeUnavailableWorkout,
  type WorkoutProofVerdict,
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
/** Reconcile foreground signals without rereading a settled owned panel. */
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
    let phaseRevision = 0;
    let mounted = true;
    let offset: ReturnType<typeof captureOverviewForegroundOffset>;
    const workoutProof = createWorkoutProofRecovery({
      revision: () => phaseRevision,
      restoreOffset: owner => restoreOffset(owner),
      publish: publishWorkout,
      retire: retireWorkout,
      sourceChanged: retry,
    });
    let parkedRefusal: typeof heartReceipt.current;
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
      const receipt = heartReceipt.current;
      if (phase === 'inactive' || phase === 'background') {
        if (!parked)
          parkedRefusal =
            receipt?.workout.status === 'unavailable' && !activeRead.current
              ? receipt
              : undefined;
        if (receipt?.revalidate || parkedRefusal)
          offset ??= captureOverviewForegroundOffset(
            position,
            loadGeneration.current,
          );
        resumed = false;
        recovery.pause();
        phaseRevision++;
        parked = true;
        if (!interruptedWorkout.current?.pause() && activeRead.current) {
          deferredRead.current ??= 0;
          activeRead.current.abort();
          activeRead.current = undefined;
        }
      } else if (phase === 'active' && !resumed && foreground()) {
        const generation = loadGeneration.current;
        const revision = phaseRevision;
        const ownerCurrent = () =>
          mounted &&
          generation === loadGeneration.current &&
          !sawLock &&
          foreground();
        const phaseCurrent = (owner = receipt) =>
          owner === heartReceipt.current &&
          ownerCurrent() &&
          revision === phaseRevision;
        if (deferredRead.current !== undefined || takeStartupWake()) {
          offset = undefined;
          recovery.clear();
          workoutProof.clear();
          markResumed();
          retry();
        } else if (
          interruptedWorkout.current?.resume() ||
          recovery.resume() ||
          workoutProof.resume()
        ) {
          markResumed();
        } else if (parked && receipt?.revalidate) {
          markResumed();
          const finish = (verdict: WorkoutProofVerdict) => {
            if (!phaseCurrent()) return;
            if (verdict === 'unchanged')
              return restoreOffset(
                () =>
                  receipt === heartReceipt.current &&
                  receipt.recoveryOwnerCurrent?.() === true,
              );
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
              ownerCurrent() && receipt.recoveryOwnerCurrent?.() === true;
            recovery.request({
              current,
              async confirm(signal) {
                const accepted = await readOrdinary(signal, current);
                if (
                  !signal.aborted &&
                  ownerCurrent() &&
                  receipt.recoveryOwnerCurrent?.() !== true
                )
                  clearSnapshot();
                return accepted;
              },
              reject: () => clearSnapshot(false, true),
              accept() {
                workoutProof.request(
                  receipt,
                  () => current() && receipt === heartReceipt.current,
                );
              },
              reportUnavailable() {
                offset = undefined;
                retireWorkout();
                reportUnavailable();
              },
            });
          };
          receipt.revalidate().then(finish, () => finish('unavailable'));
        } else if (parked && parkedRefusal && receipt === parkedRefusal) {
          markResumed();
          resumeUnavailableWorkout(
            receipt,
            owner => phaseCurrent(owner) && presentationFocused.current,
            publishWorkout,
            restoreOffset,
          );
        } else offset = undefined;
      }
    };
    const discardProtectedState = () => {
      offset = undefined;
      recovery.clear();
      workoutProof.clear();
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
