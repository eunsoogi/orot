import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

/** Select only the typed original known to the attached live session. */
export function overviewPossibilityStamp(session?: ConversationSession) {
  const latest = session?.messages
    .slice()
    .reverse()
    .find(
      row =>
        row.committedPossibilityOriginal ||
        row.committedOverviewPossibilityCreatedAt,
    );
  const artifactId = latest?.retainedTurnId;
  const createdAt =
    latest?.committedPossibilityCreatedAt ??
    latest?.committedOverviewPossibilityCreatedAt;
  return { artifactId, createdAt };
}
/** This is lifetime authority and deliberately independent of foreground. */
export function ownsOverviewPossibilitySelection(
  store: ConversationSessions,
  expected: {
    sessionId: number;
    leaseId: string;
    leaseVersion: number;
    modelAdmission: number | undefined;
    artifactId: string | undefined;
    createdAt: string | undefined;
  },
) {
  const {
    sessionId,
    leaseId,
    leaseVersion,
    modelAdmission,
    artifactId,
    createdAt,
  } = expected;
  const now = store.getSnapshot();
  const row = now.sessions.find(item => item.id === sessionId);
  const attached = store.savedReportLease(sessionId);
  const stamp = overviewPossibilityStamp(row);
  return (
    store.ownsActiveSession(sessionId) &&
    now.activeId === sessionId &&
    !!row &&
    !row.quarantined &&
    !row.restoring &&
    !row.restoreFailed &&
    !row.modelSelectionPending &&
    !row.modelSelectionFailed &&
    row.modelSelectionAdmissionRevision === modelAdmission &&
    !row.leaseRefreshRequired &&
    attached?.id === leaseId &&
    attached.version === leaseVersion &&
    stamp.artifactId === artifactId &&
    stamp.createdAt === createdAt
  );
}
