import { useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { readmitRetainedRecentPair } from '../storage/settledRecentPublication';
import type { createRecentPaintReadmission } from './recentPaintReadmission';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
import type { RecordsTabAuthority } from './useAppRootTab';

/** React can publish the replacement lease after native foreground notification. */
export type WarmRecentPaint<T> = Readonly<{
  value: T;
  route: object;
  reprove?: () => Promise<boolean>;
}>;

export function useRetainedRecentReadmission<T>({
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
}: {
  admission: ReturnType<typeof createRecentPaintReadmission>;
  clear: () => void;
  eligible: boolean;
  freshLease?: RecentMaterialReadyLease;
  ownership?: NavigationRouteOwnership;
  paintOwner?: RecentMaterialReadyLease;
  painted: Readonly<{
    current:
      | {
          value: T;
          media: { receipt: SettledRecentReceipt };
          material: { receipt: SettledRecentReceipt };
        }
      | undefined;
  }>;
  routeIdentity: object;
  tab?: RecordsTabAuthority;
  visible: boolean;
  wake: number;
  setWarm: (value: WarmRecentPaint<T> | undefined) => void;
  setBlocked: (value: boolean) => void;
}) {
  const live = useRef({ visible, freshLease });
  live.current = { visible, freshLease };
  const previousLease = useRef(freshLease);
  useLayoutEffect(() => {
    const previous = previousLease.current;
    previousLease.current = freshLease;
    // Readiness can rotate without an AppState change. Retire the old cursor
    // but reprove the settled pair instead of starting another payload read.
    if (
      previous &&
      previous !== freshLease &&
      painted.current &&
      paintOwner?.isCurrent() &&
      paintOwner.database === previous.database &&
      (!freshLease || freshLease.database === paintOwner.database)
    ) {
      admission.cover();
      setWarm(undefined);
      setBlocked(true);
    }
  }, [admission, freshLease, painted, paintOwner, setBlocked, setWarm]);
  useLayoutEffect(() => {
    if (!paintOwner || !eligible || !visible || !freshLease) return;
    const exact = painted.current;
    const native = conversationExecutionNative();
    if (!exact || !native?.bridgeAvailable) return;
    const tabCurrent = tab?.capture();
    const ready = () =>
      live.current.visible &&
      live.current.freshLease === freshLease &&
      AppState.currentState === 'active' &&
      native.currentPhase?.() === 'active' &&
      (tabCurrent?.() ?? true) &&
      (ownership?.isCurrent() ?? true) &&
      paintOwner.isCurrent() &&
      freshLease.isCurrent();
    const pair = recentPairForPaint(exact, () =>
      native.protectedDataAvailable(),
    );
    const prove = (current: () => boolean, reveal: () => void) =>
      readmitRetainedRecentPair(
        {
          ...pair,
          paint: paintOwner,
          freshLease: { database: freshLease.database, isCurrent: current },
        },
        reveal,
      );
    admission
      .admit({
        ready,
        prove,
        reveal: () => {
          // A later press independently rechecks the same first-page source
          // revision on its fresh lease; it never reuses an old action witness.
          setWarm({
            value: exact.value,
            route: routeIdentity,
            reprove: () =>
              prove(
                () => ready() && painted.current === exact,
                () => {},
              ),
          });
          setBlocked(false);
        },
        reject: clear,
      })
      .catch(() => undefined);
  }, [
    admission,
    clear,
    eligible,
    freshLease,
    ownership,
    paintOwner,
    painted,
    routeIdentity,
    setBlocked,
    setWarm,
    tab,
    visible,
    wake,
  ]);
}

/** Covered, retired, or foreign route state cannot opt into interactive paint. */
export function currentRecentWarmPaint<T>(
  warm: WarmRecentPaint<T> | undefined,
  route: object,
  visible: boolean,
  ownership?: NavigationRouteOwnership,
) {
  return visible &&
    AppState.currentState === 'active' &&
    warm?.route === route &&
    (ownership?.isCurrent() ?? true)
    ? warm
    : undefined;
}

/** Use the exact already-painted pair for both legacy and retained admission. */
export function recentPairForPaint(
  exact: {
    media: { receipt: SettledRecentReceipt };
    material: { receipt: SettledRecentReceipt };
  },
  protectedReadable: () => Promise<boolean | null>,
) {
  const media = exact.media.receipt;
  const material = exact.material.receipt;
  return {
    media: { receipt: media, frontier: media.frontier },
    material: { receipt: material, frontier: material.frontier },
    firstPageOnly: true,
    protectedReadable,
  };
}
