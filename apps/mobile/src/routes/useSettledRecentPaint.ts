import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { readmitSettledRecentPair } from '../storage/settledRecentPublication';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
import type { RecordsTabAuthority } from './useAppRootTab';
import {
  captureRecentPaintReceipt,
  createRecentPaintReadmission,
  matchesRecentPaintRows,
} from './recentPaintReadmission';
import {
  useRetainedRecentReadmission,
  type WarmRecentPaint,
  currentRecentWarmPaint,
  recentPairForPaint,
} from './useRetainedRecentReadmission';
type ReceiptSlot = { receipt: SettledRecentReceipt; release: () => void };
type Paint<T> = {
  routeIdentity: object;
  value: T;
  media: ReceiptSlot;
  material: ReceiptSlot;
};
export function useSettledRecentPaint<T>(
  eligible: boolean,
  ownership?: NavigationRouteOwnership,
  tab?: RecordsTabAuthority,
  paintOwner?: RecentMaterialReadyLease,
  freshLease?: RecentMaterialReadyLease,
  visible = true,
) {
  const latest = useRef<{ media?: ReceiptSlot; material?: ReceiptSlot }>({});
  const painted = useRef<Paint<T> | undefined>(undefined);
  const generation = useRef(0);
  const scope = useMemo(
    () => ({
      routeIdentity: { eligible, ownership, tab, paintOwner },
      admission: createRecentPaintReadmission(),
    }),
    [eligible, ownership, tab, paintOwner],
  );
  const { routeIdentity, admission } = scope;
  const [wake, setWake] = useState(0);
  const signal = () => setWake(value => value + 1);
  const lastPhase = useRef(AppState.currentState);
  const [warm, setWarm] = useState<WarmRecentPaint<T>>();
  const [blocked, setBlocked] = useState(false);
  const release = useCallback((slot?: ReceiptSlot) => {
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
    if (!eligible) {
      clear();
      return;
    }
    lastPhase.current = AppState.currentState;
    setWarm(undefined);
    setBlocked(false);
    let mounted = true;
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
            else if (paintOwner) signal();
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
      } else if (paintOwner) signal();
    });
    const tabEvents = tab?.subscribe(() => {
      if (!paintOwner) clear();
      else if (tab.capture()()) signal();
      else cover();
    });
    const change = AppState.addEventListener('change', phase => {
      const previous = lastPhase.current;
      lastPhase.current = phase;
      if (paintOwner) {
        if (phase === 'inactive' || phase === 'background') cover();
        else if (phase === 'active') signal();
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
        mounted &&
        generation.current === ticket &&
        AppState.currentState === 'active' &&
        native.currentPhase?.() === 'active' &&
        (ownership?.isCurrent() ?? true) &&
        (sameTab?.() ?? true);
      const pair = recentPairForPaint(exact, () =>
        native.protectedDataAvailable(),
      );
      const reveal = () => {
        setWarm({ value: exact.value, route: routeIdentity });
        setBlocked(false);
      };
      readmitSettledRecentPair({ ...pair, activeOwner: current }, reveal).then(
        ok => {
          if (!ok && mounted && generation.current === ticket) clear();
        },
      );
    });
    return () => {
      mounted = false;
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
  // A repeated cover can happen after the readers have dropped their cursors.
  // The last settled pair still owns the pixels while its receipts stay live.
  const held = painted.current;
  const suspendedPaint =
    eligible &&
    visible &&
    paintOwner?.isCurrent() &&
    (AppState.currentState === 'inactive' ||
      AppState.currentState === 'background') &&
    (ownership?.isCurrent() ?? true) &&
    held?.routeIdentity === routeIdentity &&
    held.media.receipt.current() &&
    held.material.receipt.current()
      ? held.value
      : undefined;
  return {
    blocked: blocked || Boolean(currentWarm?.reprove),
    rejectWarm: clear,
    warm: currentWarm?.value,
    suspendedPaint,
    reproveWarm: currentWarm?.reprove,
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
      const { media, material } = latest.current;
      if (
        !media?.receipt.current() ||
        !material?.receipt.current() ||
        !matchesRecentPaintRows(media.receipt, mediaRows) ||
        !matchesRecentPaintRows(material.receipt, materialRows)
      )
        return;
      const old = painted.current;
      if (old?.media !== media) release(old?.media);
      if (old?.material !== material) release(old?.material);
      painted.current = { routeIdentity, value, media, material };
      if (warm !== undefined) setWarm(undefined);
    },
  };
}
