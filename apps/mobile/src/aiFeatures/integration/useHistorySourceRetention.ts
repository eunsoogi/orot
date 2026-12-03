import { useLayoutEffect, useRef } from 'react';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

type Lease = Readonly<{ id: string; version: number }>;

/** An inert covered transcript may keep only its last admitted session and
 * lease. Covering History grants neither actions nor new reads. */
export function useHistorySourceRetention(
  session: ConversationSession,
  lease: Lease | undefined,
  visible: boolean,
  coveredByOwnSource: boolean,
) {
  const lastOwner = useRef<{ sessionId: number; lease: Lease } | undefined>(
    undefined,
  );
  const matches =
    lastOwner.current?.sessionId === session.id &&
    lastOwner.current.lease.id === lease?.id &&
    lastOwner.current.lease.version === lease?.version;
  const admitted =
    !session.quarantined &&
    !session.restoring &&
    !session.restoreFailed &&
    !session.leaseRefreshRequired &&
    !session.modelSelectionFailed &&
    !session.modelSelectionPending;

  // Do not re-admit a lost owner merely because it appears again underneath
  // the source. It has to be current and visible before another cover.
  useLayoutEffect(() => {
    if (visible && admitted && lease) {
      lastOwner.current = { sessionId: session.id, lease };
    } else if (!coveredByOwnSource || !matches || !admitted) {
      lastOwner.current = undefined;
    }
  }, [admitted, coveredByOwnSource, lease, matches, session.id, visible]);

  return coveredByOwnSource && matches && admitted;
}
