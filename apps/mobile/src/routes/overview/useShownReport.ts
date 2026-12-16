import { useCallback, useRef, useState } from 'react';
import {
  sourceDeletionDetailsInDispatch,
  type LocalSourceDeletionOrigin,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';
import type { ShownReportPresence } from './shownReportPresence';

type Shown = { presence: ShownReportPresence; sessionId: number };

/** What a saved report card currently shows, so a source deletion that
 * cannot have removed it changes nothing: no loading and no read. Any other
 * deletion, or one while nothing settled is tracked, reads again. */
export function useShownReport(
  invalidate: () => void,
  observeWithdrawal?: (details: SourceDeletionDetails | undefined) => void,
) {
  const shown = useRef<Shown | undefined>(undefined);
  // The last display that showed a saved report, kept while the card loads
  // or shows an error so a restored conversation can bring it back.
  const lastShown = useRef<Shown | undefined>(undefined);
  const [tracked, setTracked] = useState<Shown | undefined>(undefined);
  /** Track the settled display of `sessionId`, or nothing while loading. */
  const track = useCallback(
    (presence: ShownReportPresence | undefined, sessionId?: number) => {
      const next =
        presence && sessionId !== undefined
          ? { presence, sessionId }
          : undefined;
      shown.current = next;
      if (next?.presence.shows()) lastShown.current = next;
      else if (next && lastShown.current?.sessionId !== next.sessionId)
        lastShown.current = undefined;
      setTracked(next);
      presence?.settle().catch(() => {});
    },
    [],
  );
  const sourceDeleted = useCallback(
    (origin: LocalSourceDeletionOrigin, ids?: ReadonlySet<string>) => {
      const details = sourceDeletionDetailsInDispatch();
      if (shown.current?.presence.affects(origin, ids, details) === false)
        return;
      observeWithdrawal?.(details);
      track(undefined);
      invalidate();
    },
    [invalidate, track, observeWithdrawal],
  );
  const isTracking = useCallback(() => shown.current !== undefined, []);
  /** The current display, or the last saved report shown, derives from a
   * report in conversation `id`. */
  const dependsOnSession = useCallback(
    (id: string) =>
      [shown.current, lastShown.current].some(
        display => display?.presence.dependsOnSession(id) === true,
      ),
    [],
  );
  return { track, sourceDeleted, tracked, isTracking, dependsOnSession };
}

/** A source deletion refreshes the conversation: it restores its history
 * and drops answer messages that may cite the deleted rows. While `hold`
 * (such a transient or dropped selection) and the same conversation's
 * tracked display was not affected, keep the selection that display was
 * read with; a later selection either matches it (nothing is read) or
 * differs (it is read). */
export function useRestoreHeldSelection<T>(
  sessionId: number | undefined,
  hold: boolean,
  tracked: Readonly<{ sessionId: number }> | undefined,
  selection: T,
): T {
  const held = useRef({ id: sessionId, selection });
  if (hold && tracked?.sessionId === sessionId && held.current.id === sessionId)
    return held.current.selection;
  held.current = { id: sessionId, selection };
  return selection;
}
