import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
import type { RecordsTabAuthority } from './useAppRootTab';
import {
  captureRecentPaintReceipt,
  createRecentPaintReadmission,
  matchingRecentPaintPair,
  suspendedRecentPaint,
  type RecentPaint,
  type RecentReceiptSlot,
  type RecentReceiptSlots,
} from './recentPaintReadmission';
import {
  useRetainedRecentReadmission,
  type WarmRecentPaint,
  currentRecentWarmPaint,
  readmitLegacyRecentPaint,
} from './useRetainedRecentReadmission';
export function useSettledRecentPaint<T>(
  eligible: boolean,
  ownership?: NavigationRouteOwnership,
  tab?: RecordsTabAuthority,
  paintOwner?: RecentMaterialReadyLease,
  freshLease?: RecentMaterialReadyLease,
  visible = true,
  rejectPaint?: () => void,
) {
  const latest = useRef<RecentReceiptSlots>({});
  const painted = useRef<RecentPaint<T> | undefined>(undefined);
  const generation = useRef(0);
  const { routeIdentity, admission } = useMemo(
    () => ({
      routeIdentity: { eligible, ownership, tab, paintOwner },
      admission: createRecentPaintReadmission(),
    }),
    [eligible, ownership, tab, paintOwner],
  );
  const [wake, setWake] = useState(0);
  const [warm, setWarm] = useState<WarmRecentPaint<T>>();
  const [blocked, setBlocked] = useState(false);
  const release = useCallback((slot?: RecentReceiptSlot) => {
    slot?.release();
    slot?.receipt.dispose();
  }, []);
  const dispose = useCallback(() => {
    generation.current++;
    admission.revoke();
    const slots = new Set([
      latest.current.media,
      latest.current.material,
      painted.current?.media,
      painted.current?.material,
    ]);
    latest.current = {};
    painted.current = undefined;
    for (const slot of slots) release(slot);
  }, [admission, release]);
  const clear = useCallback(() => {
    dispose();
    setWarm(undefined);
    setBlocked(false);
  }, [dispose]);
  const receive = useCallback(
    (role: 'media' | 'material', receipt?: SettledRecentReceipt) => {
      const next = captureRecentPaintReceipt(role, clear, receipt);
      if (!next) return;
      const previous = latest.current[role];
      if (previous && previous !== painted.current?.[role]) release(previous);
      latest.current[role] = next;
    },
    [clear, release],
  );
  const publishMedia = useCallback(
    (r?: SettledRecentReceipt) => receive('media', r),
    [receive],
  );
  const publishMaterial = useCallback(
    (r?: SettledRecentReceipt) => receive('material', r),
    [receive],
  );
  useLayoutEffect(() => {
    if (!eligible) return clear();
    let lastPhase = AppState.currentState;
    setWarm(undefined);
    setBlocked(false);
    const sameTab = tab?.capture();
    const native = conversationExecutionNative();
    const cover = () => {
      admission.cover();
      setWarm(undefined);
      setBlocked(Boolean(painted.current));
    };
    const releaseNative = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (event.kind === 'protectedData' && !event.available) clear();
          if (event.kind === 'phase') {
            const phase = native.currentPhase?.();
            if (phase === 'unknown' || !phase) clear();
            else if (paintOwner && phase !== 'active') cover();
            else if (phase === 'background') clear();
            else if (paintOwner) setWake(value => value + 1);
            else if (phase === 'inactive') {
              generation.current++;
              setWarm(undefined);
              setBlocked(Boolean(painted.current));
            }
          }
        })
      : undefined;
    const route = ownership?.subscribe(() => {
      if (!ownership.isCurrent()) {
        if (paintOwner?.isCurrent()) cover();
        else clear();
      } else if (paintOwner) setWake(value => value + 1);
    });
    const tabEvents = tab?.subscribe(() => {
      if (!paintOwner) clear();
      else if (tab.capture()()) setWake(value => value + 1);
      else cover();
    });
    const change = AppState.addEventListener('change', phase => {
      const previous = lastPhase;
      lastPhase = phase;
      if (paintOwner) {
        if (phase === 'inactive' || phase === 'background') cover();
        else if (phase === 'active') setWake(value => value + 1);
        else clear();
        return;
      }
      if (
        phase === 'background' ||
        (phase !== 'inactive' && phase !== 'active')
      ) {
        clear();
        return;
      }
      if (phase === 'inactive' && previous === 'active') {
        generation.current++;
        setWarm(undefined);
        setBlocked(Boolean(painted.current));
      }
      if (phase !== 'active' || previous !== 'inactive') return;
      const exact = painted.current;
      const ticket = generation.current;
      if (!exact || !native?.bridgeAvailable) {
        clear();
        return;
      }
      const current = () =>
        generation.current === ticket &&
        AppState.currentState === 'active' &&
        native.currentPhase?.() === 'active' &&
        (ownership?.isCurrent() ?? true) &&
        (sameTab?.() ?? true);
      readmitLegacyRecentPaint(
        exact,
        () => native.protectedDataAvailable(),
        current,
        () => {
          setWarm({ value: exact.value, route: routeIdentity });
          setBlocked(false);
        },
      ).then(ok => {
        if (!ok && generation.current === ticket) clear();
      });
    });
    return () => {
      change.remove();
      releaseNative?.();
      route?.();
      tabEvents?.();
      dispose();
    };
  }, [
    admission,
    eligible,
    ownership,
    tab,
    clear,
    dispose,
    paintOwner,
    routeIdentity,
  ]);
  useRetainedRecentReadmission({
    admission,
    clear,
    eligible,
    freshLease,
    ownership,
    paintOwner,
    painted,
    routeIdentity,
    rejectPaint,
    tab,
    visible,
    wake,
    setWarm,
    setBlocked,
  });
  const currentWarm = currentRecentWarmPaint(
    warm,
    routeIdentity,
    visible && Boolean(painted.current),
    ownership,
  );
  return {
    blocked: blocked || Boolean(currentWarm?.reprove),
    checkingReturn: blocked && !currentWarm,
    rejectWarm: clear,
    warm: currentWarm?.value,
    suspendedPaint: suspendedRecentPaint(
      painted.current,
      routeIdentity,
      eligible && visible && paintOwner?.isCurrent() === true,
      ownership,
    ),
    reproveWarm: currentWarm?.reprove,
    returnRevision: currentWarm?.returnRevision,
    publishMedia,
    publishMaterial,
    recordPaint(
      value: T,
      firstPage: boolean,
      mediaRows: readonly { key: string; createdAt: string }[],
      materialRows: readonly { key: string; createdAt: string }[],
    ) {
      if (!eligible || !visible || AppState.currentState !== 'active') return;
      if (!firstPage) {
        if (painted.current) clear();
        return;
      }
      const pair = matchingRecentPaintPair(
        latest.current,
        mediaRows,
        materialRows,
      );
      if (!pair) return;
      const old = painted.current;
      if (old?.media !== pair.media) release(old?.media);
      if (old?.material !== pair.material) release(old?.material);
      painted.current = { routeIdentity, value, ...pair };
      if (warm !== undefined) setWarm(undefined);
    },
  };
}
