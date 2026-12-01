import { useLayoutEffect } from 'react';
import type { RecordsTabAuthority } from './useAppRootTab';

/** Ordinary cover resets the active stream's witness and cursor, not the
 * independent paint receipt for the exact retained scene. Mutations and
 * security revocations call invalidate directly, never through this path. */
export function coverRecentStream(
  paintOwner: (() => boolean) | undefined,
  reset: () => void,
  invalidate: () => void,
) {
  if (paintOwner?.() === true) reset();
  else invalidate();
}

/** Exact active database subscription may retire the paint on a real mutation. */
export function useRecentOwnedInvalidation({
  active,
  captureCurrent,
  canAccess,
  invalidate,
  pageEpoch,
  subscribeOwnedChanges,
  visibilityRevision,
}: {
  active: boolean;
  captureCurrent: () => () => boolean;
  canAccess: () => boolean;
  invalidate: () => void;
  pageEpoch: number;
  subscribeOwnedChanges?: (
    current: () => boolean,
    invalidate: () => void,
  ) => () => void;
  visibilityRevision: Readonly<{ current: number }>;
}) {
  useLayoutEffect(() => {
    if (!active || !subscribeOwnedChanges) return;
    const current = captureCurrent();
    const revision = visibilityRevision.current;
    return subscribeOwnedChanges(
      () => revision === visibilityRevision.current && current() && canAccess(),
      invalidate,
    );
  }, [
    active,
    captureCurrent,
    canAccess,
    invalidate,
    pageEpoch,
    subscribeOwnedChanges,
    visibilityRevision,
  ]);
}

/** Root tab intent retires captured cursors before the next React commit. */
export function useRecentTabCover(
  tab: RecordsTabAuthority | undefined,
  cover: () => void,
) {
  useLayoutEffect(() => tab?.subscribe(cover), [tab, cover]);
}

export type RecentWarmPaintPort = Readonly<{
  blocked: boolean;
  awaitWriterSettlement?: boolean;
  settledOwner?: () => boolean;
  publish(
    receipt?: import('./recentSavedMaterialPageTypes').SettledRecentReceipt,
  ): void;
}>;
