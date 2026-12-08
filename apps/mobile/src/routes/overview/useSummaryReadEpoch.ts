import { useCallback, useReducer, useRef } from 'react';
import type { SummaryState } from './OverviewHealthSummaryResult';
import type { ShownSummaryTurn } from './shownSummaryTurn';

/** A read keeps a shown saved Summary until its own result settles; only a
 * card with nothing valid to show says it is loading. The kept Summary is a
 * new state object so the card renders once with the new read's epoch, and
 * its actions follow that read instead of the one it replaced. */
export const keepShownSummary = (shown: SummaryState): SummaryState =>
  shown.status === 'saved' ? { ...shown } : { status: 'loading' };

/** The Summary card's read epoch. `invalidate` drops what is shown at once
 * (a local data clear, a deletion that reaches the shown Summary, a lost
 * route, or a conversation hide). `revalidate` reads again and keeps the
 * shown Summary until that read settles, leaving the current epoch intact
 * until the read effect replaces it. */
export function useSummaryReadEpoch(
  setState: (state: SummaryState) => void,
  shownTurn: { current: ShownSummaryTurn | undefined },
) {
  const epoch = useRef<AbortController | undefined>(undefined);
  const settled = useRef(false);
  const [ver, wake] = useReducer((n: number) => n + 1, 0);
  const abort = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settled.current = false;
  }, []);
  const reread = useCallback(
    (clear: boolean) => {
      // Forget the kept selection so the next read is not skipped as the
      // same displayed Summary.
      shownTurn.current = undefined;
      // A refresh leaves the current epoch in place until the read effect
      // replaces it, so the shown Summary and its actions never render
      // through an empty epoch; that effect's cleanup aborts the old read.
      if (clear) {
        abort();
        setState({ status: 'loading' });
      }
      wake();
    },
    [abort, setState, shownTurn],
  );
  const invalidate = useCallback(() => reread(true), [reread]);
  const revalidate = useCallback(() => reread(false), [reread]);
  return { epoch, settled, ver, abort, invalidate, revalidate };
}
