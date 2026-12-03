import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { useGeneratedReportAccess } from './useGeneratedReportAccess';
import { watchSavedReportNativeProtection } from './savedReportNativeProtection';

type BodyOwner = {
  controller: AbortController;
  current: () => boolean;
};

/** Only the report's settled body may outlive an ordinary app transition. */
export function useSavedReportBodyReturn(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  abort: () => void,
  suspend: () => void,
  canPark: () => boolean,
) {
  const body = useRef<BodyOwner | undefined>(undefined);
  const epoch = useRef(0);
  const parked = useRef(false);
  const [blocked, setBlocked] = useState(false);
  const resume = useCallback(() => {
    parked.current = false;
    setBlocked(false);
  }, []);
  const retire = useCallback(() => {
    ++epoch.current;
    body.current = undefined;
    resume();
    invalidate();
  }, [invalidate, resume]);
  const mayPark = useCallback(() => {
    const exact = body.current;
    return Boolean(
      exact && !exact.controller.signal.aborted && exact.current() && canPark(),
    );
  }, [canPark]);
  const cover = useCallback(() => {
    ++epoch.current;
    const phase = AppState.currentState;
    if ((phase === 'inactive' || phase === 'background') && mayPark()) {
      parked.current = true;
      setBlocked(true);
    } else suspend();
  }, [mayPark, suspend]);
  const { accessVersion, canAccess: focused } = useGeneratedReportAccess(
    active,
    ownership,
    retire,
    abort,
    false,
    cover,
  );
  useLayoutEffect(() => {
    if (!focused() || !parked.current) return;
    if (!mayPark()) return retire();
    const exact = body.current;
    const ticket = epoch.current;
    const reprove = async () => {
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) return;
      const available = await native.protectedDataAvailable().catch(() => null);
      if (epoch.current !== ticket || body.current !== exact || !focused())
        return;
      if (!mayPark() || available === false) retire();
      else if (available === true && native.currentPhase?.() === 'active')
        resume();
    };
    reprove().catch(() => undefined);
  }, [accessVersion, focused, mayPark, resume, retire]);
  const admit = useCallback(
    (controller: AbortController, current?: () => boolean) => {
      if (!current) return true;
      if (!current()) return false;
      const watcher = watchSavedReportNativeProtection(
        controller.signal,
        retire,
        undefined,
        mayPark,
      );
      if (!watcher || controller.signal.aborted || !current()) return false;
      body.current = { controller, current };
      return true;
    },
    [mayPark, retire],
  );
  const canAccess = useCallback(() => {
    const exact = body.current;
    return (
      focused() &&
      !parked.current &&
      (!exact || exact.controller.signal.aborted || exact.current())
    );
  }, [focused]);
  return { accessVersion, admit, blocked, canAccess, mayPark, retire };
}
