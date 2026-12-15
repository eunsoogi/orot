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
  const recovered = session?.possibilityRollbackStamp;
  if (recovered && (!createdAt || recovered.createdAt > createdAt))
    return recovered;
  return { artifactId, createdAt };
}
/** This is lifetime authority and deliberately independent of foreground.
 * `held` (see useRestoreHeldSelection): the displayed report survived a
 * source deletion's conversation refresh, so a restore in progress or a
 * dropped answer stamp keeps it; a different stamp never does. */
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
  held = false,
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
    (!row.restoring || held) &&
    !row.restoreFailed &&
    // #3150: preparing or failing to prepare a model for a request never
    // retires the saved read; an admitted model change still does.
    row.modelSelectionAdmissionRevision === modelAdmission &&
    !row.leaseRefreshRequired &&
    attached?.id === leaseId &&
    attached.version === leaseVersion &&
    ((stamp.artifactId === artifactId && stamp.createdAt === createdAt) ||
      (held && stamp.artifactId === undefined))
  );
}
