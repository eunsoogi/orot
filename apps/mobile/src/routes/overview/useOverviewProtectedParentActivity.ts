import {
  resumeUnavailableWorkout,
  restoreOverviewWorkoutProof,
} from './restoreOverviewWorkoutProof';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import {
  captureOverviewForegroundOffset,
  createOverviewForegroundRecovery,
} from './overviewForegroundReadPolicy';

/** Reconcile both foreground signals. A settled panel reuses unchanged data;
 * only unfinished or invalidated work can request a fresh protected read. */
export function useOverviewProtectedParentActivity(input: {
  focused: boolean;
  protectedDataLocked: boolean;
  loadGeneration: { current: number };
  activeRead: { current: AbortController | undefined };
  heartReceipt: { current: OverviewHeartWorkoutSnapshot | undefined };
  deferredRead: { current: number | undefined };
  retry: () => void;
  clearSnapshot: (abort?: boolean, keepWorkoutReceipt?: boolean) => void;
  retireWorkout: (keepReceipt?: boolean) => void;
  publishWorkout: (snapshot: OverviewHeartWorkoutSnapshot) => void;
  readOrdinary: (
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<boolean>;
  reportUnavailable: () => void;
  setProtectedDataLocked: (locked: boolean) => void;
}) {
  const {
    focused,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    retry,
    clearSnapshot,
    retireWorkout,
    publishWorkout,
    readOrdinary,
    reportUnavailable,
    setProtectedDataLocked,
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
      if (!saved) return;
      // Restore only geometry, after the same owner has settled.
      saved.restore(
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
      if (!focused || sawLock) return;
      if (phase === 'inactive' || phase === 'background') {
        if (!parked && !offset && heartReceipt.current?.revalidate)
          offset = captureOverviewForegroundOffset(
            position,
            loadGeneration.current,
          );
        resumed = false;
        if (phase === 'background') wentToBackground = true;
        recovery.pause();
        phaseRevision++;
        parked = true;
        if (activeRead.current) {
          deferredRead.current ??= 0;
          activeRead.current.abort();
          activeRead.current = undefined;
        }
      } else if (phase === 'active' && !resumed && foreground()) {
        const fromBackground = wentToBackground;
        wentToBackground = false;
        const workout = heartReceipt.current;
        if (deferredRead.current !== undefined) {
          offset = undefined;
          recovery.clear();
          markResumed();
          retry();
        } else if (recovery.resume()) {
          markResumed();
        } else if (fromBackground && workout?.recoverWorkoutOnForeground) {
          markResumed();
          const generation = loadGeneration.current;
          const revision = phaseRevision;
          resumeUnavailableWorkout(
            workout,
            () =>
              mounted &&
              !sawLock &&
              generation === loadGeneration.current &&
              revision === phaseRevision &&
              workout === heartReceipt.current &&
              foreground(),
            publishWorkout,
          );
        } else if (parked && heartReceipt.current?.revalidate) {
          markResumed();
          const receipt = heartReceipt.current;
          const generation = loadGeneration.current;
          const revision = phaseRevision;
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
          receipt.revalidate!().then(finish, () => finish('unavailable'));
        }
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
    retry,
    clearSnapshot,
    retireWorkout,
    publishWorkout,
    readOrdinary,
    reportUnavailable,
    setProtectedDataLocked,
    position,
  ]);
}
