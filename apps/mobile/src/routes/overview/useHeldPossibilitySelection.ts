import { useMemo, useRef, useSyncExternalStore } from 'react';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewPossibilityStamp } from './overviewPossibilityOwnership';
import { useRestoreHeldSelection } from './useShownReport';

/** The Possibility card's selection: the live session and lease, and the
 * ones its tracked display holds through a source deletion's conversation
 * refresh. `holding` tells ownership checks that such a hold is in effect. */
export function useHeldPossibilitySelection(
  store: ConversationSessions,
  tracked: Parameters<typeof useRestoreHeldSelection>[2],
) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const live = snapshot.sessions.find(row => row.id === snapshot.activeId);
  const liveLease = live && store.savedReportLease(live.id);
  const { session, lease } = useRestoreHeldSelection(
    snapshot.activeId,
    Boolean(live?.restoring),
    tracked,
    useMemo(() => ({ session: live, lease: liveLease }), [live, liveLease]),
  );
  // A source deletion can drop the answer message that stamps this report
  // (conversationHealthDeletion) without removing the report itself.
  const liveStamp = overviewPossibilityStamp(session);
  const { artifactId, createdAt } = useRestoreHeldSelection(
    snapshot.activeId,
    liveStamp.artifactId === undefined,
    tracked,
    useMemo(
      () => liveStamp,
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Recompute only when the stamp identity (artifact id and creation time) changes, not for each new stamp object.
      [liveStamp.artifactId, liveStamp.createdAt],
    ),
  );
  const holding = useRef(false);
  holding.current =
    session !== live ||
    (liveStamp.artifactId === undefined && artifactId !== undefined);
  return { live, liveLease, session, lease, artifactId, createdAt, holding };
}
