import type { ConversationEntryContext } from './conversationIntent';

/**
 * How a Conversation entry context (an intent the app opened the turn with)
 * relates to the user's own words. A save lane that binds a statement or an
 * answer may only follow an entry that is not already bound to an
 * appointment, a Daily Report or a typed possibility report.
 */
export function conversationEntryLanes(
  remoteMemory: boolean | ConversationEntryContext | undefined,
  inputOrigin: 'composer' | 'shortcut' | undefined,
) {
  const entry = typeof remoteMemory === 'object' ? remoteMemory : undefined;
  const unbound =
    entry &&
    !entry.appointmentId &&
    !entry.dailyReport &&
    !entry.directDailyReportRequest &&
    !entry.typedPossibilityReport;
  /** An unbound ordinary Conversation entry. */
  const untargetedComposerEntry = unbound && entry.intent === 'conversation';
  return {
    entry,
    untargetedComposerEntry,
    /** A typed follow-up on a possibility entry that asked for no report. */
    authoredPossibilityFollowup:
      unbound &&
      entry.intent === 'possibilities' &&
      !entry.reportRequest &&
      inputOrigin === 'composer',
    plainAuthoredEntry: untargetedComposerEntry && !entry.reportRequest,
  };
}
