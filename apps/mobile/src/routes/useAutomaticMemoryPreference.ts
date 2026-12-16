import { readMemorySettingsPort } from './memorySettingsReadPort';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { useDailyMemoryActionIntent } from './useDailyMemoryActionIntent';
import type {
  MemoryRecoveryScope,
  MemoryRecoveryConnection,
} from './recoverMemorySetting';
import {
  wakeMemoryReadAfterUnlock,
  type MemoryUnlockRead,
} from './wakeMemoryReadAfterUnlock';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import type { DeviceMemoryEnrollmentScope } from '../storage/ordinaryConversationMemoryEnrollment';

export type Status =
  | 'checking'
  | 'on'
  | 'off'
  | 'unavailable'
  | 'enabling'
  | 'disabling'
  | 'enableError'
  | 'disableError'
  | 'unverifiedDisable';

/** Keep the presentation scoped to the mounted route and disclosed category.
 * Selection and app phase renew only the single-use write intent. */
export function useAutomaticMemoryPreference(
  ownership: NavigationRouteOwnership | undefined,
  memoryScope: DeviceMemoryEnrollmentScope,
) {
  const { intent, publishAction, consumeAction } = useDailyMemoryActionIntent();
  const [status, setStatus] = useState<Status>('checking');
  const [confirmed, setConfirmed] = useState<boolean>();
  const [rechecking, setRechecking] = useState<boolean | object>(false);
  const routeOwner = useRef<
    | (MemoryRecoveryScope & {
        settled?: boolean;
        connection?: MemoryRecoveryConnection;
        refresh(recovery?: MemoryUnlockRead): Promise<void>;
      })
    | null
  >(null);

  useLayoutEffect(() => {
    if (!ownership) return;
    setStatus('checking');
    setConfirmed(undefined);
    let active = false;
    let locked = false;
    let reading: object | undefined;
    let stopChanges: (() => void) | undefined;
    let stopWake: (() => void) | undefined;
    const current = (): boolean =>
      routeOwner.current === scope &&
      active &&
      !locked &&
      ownership.isCurrent() &&
      AppState.currentState === 'active';
    const scope: NonNullable<typeof routeOwner.current> = {
      current,
      async refresh(recovery) {
        if (!current() || scope.attempt) return;
        scope.neutral = undefined;
        if (recovery) scope.connection = undefined;
        else {
          stopWake?.();
          stopWake = undefined;
        }
        const attempt = {};
        reading = attempt;
        scope.attempt = attempt;
        const live = () => current() && scope.attempt === attempt;
        setRechecking(true);
        setStatus(previous =>
          previous === 'on' || previous === 'off' ? previous : 'checking',
        );
        try {
          const api = readMemorySettingsPort(memoryScope);
          stopChanges ??= api.subscribe?.(() => {
            // Own writes already read back their result before settling.
            if (!scope.attempt || scope.attempt === reading) invalidate();
          });
          if (!live()) return;
          const owner = await api.openOwner();
          if (!live() || recovery?.current() === false) return;
          const read = () => api.readSettings(owner);
          if (!recovery) scope.connection = { owner, read };
          const next = await read();
          if (recovery && !(live() && (await recovery.confirm()))) return;
          if (live() && recovery?.current() !== false) {
            scope.connection = { owner, read };
            scope.settled = next !== 'unavailable';
            publishAction(scope.settled);
            scope.neutral = next === 'unavailable' ? {} : undefined;
            setConfirmed(next === 'unavailable' ? undefined : next === 'on');
            setStatus(next);
          }
        } catch (error) {
          if (live()) {
            scope.neutral = {};
            setConfirmed(undefined);
            setStatus('unavailable');
            if (!recovery)
              stopWake = wakeMemoryReadAfterUnlock(
                error,
                current,
                scope.refresh,
              );
          }
        } finally {
          if (live()) {
            if (recovery && !scope.connection) {
              scope.neutral = {};
              setConfirmed(undefined);
              setStatus('unavailable');
            }
            scope.attempt = undefined;
            setRechecking(scope.neutral ?? false);
          }
        }
      },
    };
    routeOwner.current = scope;
    // A settled preference survives selection changes. An action ticket never
    // crosses a leave, even when the same switch and value stay on screen.
    const retire = () => {
      publishAction(false);
      stopWake?.();
      scope.neutral = undefined;
      scope.cancelRecovery?.();
      scope.attempt = undefined;
      if (!scope.settled) scope.connection = undefined;
    };
    const invalidate = () => {
      scope.settled = false;
      retire();
      setConfirmed(undefined);
      setStatus('checking');
      if (current()) scope.refresh();
    };
    const sync = () => {
      const next =
        !locked && ownership.isCurrent() && AppState.currentState === 'active';
      if (ownership.isRetained?.() === false) {
        active = false;
        invalidate();
        return;
      }
      if (next === active) return;
      active = next;
      if (!next) retire();
      else if (scope.settled) publishAction(true);
      else scope.refresh();
    };
    const unsubscribe = ownership.subscribe(sync);
    const phase = subscribeToAppStateChanges(sync);
    const clear = subscribeLocalDataClear(invalidate);
    const stopProtection = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        // Keep the preference and retire only the old read or write ticket.
        locked = true;
        sync();
      },
      () => {
        if (!locked) return;
        locked = false;
        sync();
      },
    );
    sync();
    return () => {
      active = false;
      retire();
      stopChanges?.();
      stopProtection?.();
      clear();
      phase.remove();
      if (routeOwner.current === scope) routeOwner.current = null;
      unsubscribe();
    };
  }, [ownership, memoryScope, publishAction]);

  return {
    routeOwner,
    status,
    setStatus,
    confirmed,
    setConfirmed,
    rechecking,
    setRechecking,
    intent,
    publishAction,
    consumeAction,
  };
}
