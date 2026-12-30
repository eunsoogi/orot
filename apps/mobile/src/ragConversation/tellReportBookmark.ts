import { savedBookmarkId } from '../memory/savedBookmarkIds';

/** Writes the status line of a report that a typed command kept, or could not
 * keep, in the bubble that shows the report. */
export async function tellReportBookmark(
  kind: Parameters<typeof savedBookmarkId>[0],
  report: { readonly artifactId: string; readonly sessionId: string },
  saved: boolean,
) {
  // The writers load the whole store, so only a command loads them.
  const { recordConversationChange } =
    require('../storage/conversationChanges') as typeof import('../storage/conversationChanges');
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  await recordConversationChange(
    await openLocalAgentMemoryDatabase(),
    { requestId: report.artifactId, sessionId: report.sessionId },
    { item: 'memory', action: 'save' },
    saved
      ? { id: savedBookmarkId(kind, report.artifactId), kind: 'bookmark' }
      : undefined,
  );
}
