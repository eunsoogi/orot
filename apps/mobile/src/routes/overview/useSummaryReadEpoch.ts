import { useCallback, useReducer, useRef } from 'react';
import type { SummaryState } from './OverviewHealthSummaryResult';
import type { ShownSummaryTurn } from './shownSummaryTurn';

/** A read keeps a shown saved Summary until its own result settles; only a
 * card with nothing valid to show says it is loading. */
export const keepShownSummary = (shown: SummaryState): SummaryState =>
  shown.status === 'saved' ? shown : { status: 'loading' };

/** The Summary card's read epoch. `invalidate` drops what is shown at once
 * (a local data clear, a deletion that reaches the shown Summary, a lost
 * route). `revalidate` reads again but keeps the shown Summary until that
 * read settles, so a refresh never blanks a valid report (#3172). */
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
      abort();
      if (clear) setState({ status: 'loading' });
      wake();
    },
    [abort, setState, shownTurn],
  );
  const invalidate = useCallback(() => reread(true), [reread]);
  const revalidate = useCallback(() => reread(false), [reread]);
  return { epoch, settled, ver, abort, invalidate, revalidate };
}
