import { useRef } from 'react';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { ConversationSnapshot } from '../../ragConversation/conversationSessionTypes';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import {
  canReadOverviewHealthSummary,
  newestOverviewHealthSummary,
} from './overviewHealthSummaryRead';

/** Read one attached summary selection and keep its exact key available to callbacks. */
export function useOverviewHealthSummarySelection(
  store: ConversationSessions,
  canAccess: () => boolean,
) {
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const { session, lease, candidate, key } = pickOverviewHealthSummarySelection(
    store,
    snapshot,
  );
  const latest = useRef({ key, lease, candidate });
  latest.current = { key, lease, candidate };
  return { snapshot, session, lease, latest, key };
}

function pickOverviewHealthSummarySelection(
  store: ConversationSessions,
  snapshot: ConversationSnapshot,
) {
  const session = snapshot.sessions.find(
    value => value.id === snapshot.activeId,
  );
  const attached = session
    ? store.savedReportLease(snapshot.activeId)
    : undefined;
  // An attached lease keeps the selection through model preparation.
  const candidate = newestOverviewHealthSummary(session, Boolean(attached));
  const lease = canReadOverviewHealthSummary(session, Boolean(attached))
    ? attached
    : undefined;
  const key = stableJson([
    snapshot.activeId,
    lease,
    candidate,
    session?.modelSelectionAdmissionRevision,
  ]);
  return { session, lease, candidate, key };
}

export function currentOverviewHealthSummaryKey(store: ConversationSessions) {
  return pickOverviewHealthSummarySelection(store, store.getSnapshot()).key;
}
