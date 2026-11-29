import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import { createOverviewForegroundRecovery } from './overviewForegroundReadPolicy';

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
  clearSnapshot: () => void;
  retireWorkout: () => void;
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
    protectedDataLocked,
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
  const locked = useRef(protectedDataLocked);
  locked.current = protectedDataLocked;
  useEffect(() => {
    const native = conversationExecutionNative();
    let sawLock = locked.current;
    let resumed = false;
    let parked = false;
    let wentToBackground = false;
    let phaseRevision = 0;
    let mounted = true;
    const recovery = createOverviewForegroundRecovery();
    const foreground = () =>
      AppState.currentState === 'active' &&
      (native?.currentPhase?.() ?? 'active') === 'active';
    const phaseChanged = (phase: string) => {
      if (!focused || sawLock) return;
      if (phase === 'inactive' || phase === 'background') {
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
          recovery.clear();
          resumed = true;
          parked = false;
          retry();
        } else if (recovery.resume()) {
          resumed = true;
          parked = false;
        } else if (fromBackground && workout?.recoverWorkoutOnForeground) {
          resumed = true;
          parked = false;
          const generation = loadGeneration.current;
          const revision = phaseRevision;
          workout.recoverWorkoutOnForeground().then(
            next => {
              if (
                next?.revalidate &&
                mounted &&
                !sawLock &&
                generation === loadGeneration.current &&
                revision === phaseRevision &&
                workout === heartReceipt.current &&
                foreground()
              )
                publishWorkout(next);
            },
            () => undefined,
          );
        } else if (parked && heartReceipt.current?.revalidate) {
          resumed = true;
          parked = false;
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
              verdict === 'unchanged' ||
              receipt !== heartReceipt.current ||
              !stillOwned() ||
              revision !== phaseRevision ||
              !foreground()
            )
              return;
            if (
              verdict !== 'unavailable' ||
              receipt.recoveryOwnerCurrent?.() !== true
            ) {
              clearSnapshot();
              if (verdict === 'changed') retry();
              return;
            }
            // The workout verdict does not speak for sleep or ordinary charts.
            retireWorkout();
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
              reject: clearSnapshot,
              accept: () => undefined,
              reportUnavailable,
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
  ]);
}
