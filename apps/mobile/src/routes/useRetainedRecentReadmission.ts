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
  setWarm: (value: { value: T; route: object }) => void;
  setBlocked: (value: boolean) => void;
}) {
  const live = useRef({ visible, freshLease });
  live.current = { visible, freshLease };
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
    const media = exact.media.receipt;
    const material = exact.material.receipt;
    admission
      .admit({
        ready,
        prove: (current, reveal) =>
          readmitRetainedRecentPair(
            {
              media: { receipt: media, frontier: media.frontier },
              material: { receipt: material, frontier: material.frontier },
              firstPageOnly: true,
              paint: paintOwner,
              freshLease: { database: freshLease.database, isCurrent: current },
              protectedReadable: () => native.protectedDataAvailable(),
            },
            reveal,
          ),
        reveal: () => {
          setWarm({ value: exact.value, route: routeIdentity });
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
