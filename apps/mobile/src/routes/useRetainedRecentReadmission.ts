import { useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { RecentMaterialReadyLease } from '../generatedReports/certifiedRecentMaterialPage';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  currentRecentExternalVersion,
  readmitRetainedRecentPair,
  readmitSettledRecentPair,
} from '../storage/settledRecentPublication';
import type { createRecentPaintReadmission } from './recentPaintReadmission';
import type { SettledRecentReceipt } from './recentSavedMaterialPageTypes';
import type { RecordsTabAuthority } from './useAppRootTab';

/** React can publish the replacement lease after native foreground notification. */
export type WarmRecentPaint<T> = Readonly<{
  value: T;
  route: object;
  reprove?: () => Promise<boolean>;
  returnRevision?: number;
}>;

export function useRetainedRecentReadmission<T>({
  admission,
  clear,
  eligible,
  freshLease,
  ownership,
  paintOwner,
  painted,
  nativeReturnGeneration,
  confirmNativeReturn,
  routeIdentity,
  rejectPaint,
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
  nativeReturnGeneration?: number;
  confirmNativeReturn: (value: number | undefined) => void;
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
  rejectPaint?: () => void;
  tab?: RecordsTabAuthority;
  visible: boolean;
  wake: number;
  setWarm: (value: WarmRecentPaint<T> | undefined) => void;
  setBlocked: (value: boolean) => void;
}) {
  const live = useRef({ visible, freshLease });
  live.current = { visible, freshLease };
  const previousLease = useRef(freshLease);
  const returnRevision = useRef(0);
  useLayoutEffect(() => {
    if (nativeReturnGeneration === undefined || !paintOwner) return;
    admission.cover();
    setWarm(undefined);
    setBlocked(Boolean(painted.current));
  }, [
    admission,
    nativeReturnGeneration,
    paintOwner,
    painted,
    setBlocked,
    setWarm,
  ]);
  useLayoutEffect(() => {
    const previous = previousLease.current;
    previousLease.current = freshLease;
    // Readiness can rotate without an AppState change. Retire the old cursor
    // and hold the settled pair instead of starting another payload read.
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
    if (!ready()) return;
    const ticket = admission.take();
    if (!ticket) return;
    const current = () => ticket() && ready() && painted.current === exact;
    const { receipt: media } = exact.media;
    const { receipt: material } = exact.material;
    const stillCertified = () => media.current() && material.current();
    const reject = () => {
      clear();
      rejectPaint?.();
    };
    if (!stillCertified()) {
      reject();
      return;
    }
    const pair = recentPairForPaint(exact, () =>
      native.protectedDataAvailable(),
    );
    // A settled owner observes app commits, but an independent connection can
    // change the same file without retiring either live receipt.
    currentRecentExternalVersion(media, material, current).then(unchanged => {
      if (!current()) return;
      if (!stillCertified() || !unchanged) {
        reject();
        return;
      }
      confirmNativeReturn(nativeReturnGeneration);
      setWarm({
        value: exact.value,
        route: routeIdentity,
        returnRevision: ++returnRevision.current,
        reprove: () =>
          readmitRetainedRecentPair(
            {
              ...pair,
              paint: paintOwner,
              freshLease: { database: freshLease.database, isCurrent: current },
            },
            () => {},
          ),
      });
      setBlocked(false);
    });
  }, [
    admission,
    clear,
    confirmNativeReturn,
    eligible,
    freshLease,
    ownership,
    nativeReturnGeneration,
    paintOwner,
    painted,
    routeIdentity,
    rejectPaint,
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
function recentPairForPaint(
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

/** Non-root callers still require a protected readmission of their exact pair. */
export function readmitLegacyRecentPaint(
  exact: Parameters<typeof recentPairForPaint>[0],
  protectedReadable: Parameters<typeof recentPairForPaint>[1],
  activeOwner: () => boolean,
  reveal: () => void,
) {
  return readmitSettledRecentPair(
    { ...recentPairForPaint(exact, protectedReadable), activeOwner },
    reveal,
  );
}
