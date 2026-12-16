import { useLayoutEffect, useMemo, type RefObject } from 'react';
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
  publish(): void;
}>;

/** Remember only an unfinished next-page request. A new owner, refresh or
 * deletion advances the generation and cannot inherit this cursor. */
export function useRecentPageContinuation<Row>(
  pending: RefObject<AbortController | null>,
  generation: RefObject<number>,
  published: RefObject<readonly Row[]>,
  abort: () => void,
) {
  return useMemo(() => {
    let paging: AbortController | null = null;
    let interrupted: number | undefined;
    const more = (request: (before: Row) => Promise<boolean>, tail: Row) => {
      if (pending.current) return Promise.resolve(false);
      const reading = request(tail);
      paging = pending.current;
      return reading;
    };
    return {
      more,
      suspend() {
        const resume = paging && paging === pending.current;
        abort();
        paging = null;
        if (resume) interrupted = generation.current;
      },
      resume(request: (before: Row) => Promise<boolean>) {
        if (interrupted !== generation.current) return;
        interrupted = undefined;
        const tail = published.current.at(-1);
        if (tail) more(request, tail);
      },
    };
  }, [abort, generation, pending, published]);
}
