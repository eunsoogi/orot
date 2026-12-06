import type { ConversationSession } from './conversationSessionTypes';

/** Whether a continuous model selection that resolved to an existing session
 * must refresh that session's lease to the resolved target.
 *
 * A refreshed lease, or a restarted archive page, is the only way such a
 * same-session admission changes what the session's saved reports were read
 * from. Only then does the selection bump `modelSelectionAdmissionRevision`,
 * which tells At a Glance to read its saved reports again. Every send
 * re-confirms the same model, conversation and lease; that changes no saved
 * report, so it must not discard the shown cards and force a re-read while
 * the request writes, where a failed re-read would replace valid saved
 * content with a read error. */
export function leaseRefreshNeeded(
  lease: { readonly version: number } | null | undefined,
  target: { readonly version: number },
  session: Pick<ConversationSession, 'leaseRefreshRequired'>,
) {
  return (
    !lease ||
    lease.version !== target.version ||
    Boolean(session.leaseRefreshRequired)
  );
}
