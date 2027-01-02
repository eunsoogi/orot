import type {
  ConversationSession,
  ConversationSessionOptions,
} from './conversationSessionTypes';

export const modelRefreshWithholdsDisplay = (session: ConversationSession) =>
  Boolean(
    (session.modelSelectionPending || session.modelSelectionFailed) &&
    (!session.modelSelectionKeepsDisplay ||
      session.modelSelectionDisplayCurrent?.() === false),
  );

/** Never paint another route or a replaced lease's retained prose. */
export function visibleSavedHistoryDisplay(
  session: ConversationSession,
  active = true,
) {
  if (
    !active ||
    session.quarantined ||
    session.restoring ||
    session.restoreFailed ||
    session.leaseRefreshRequired ||
    modelRefreshWithholdsDisplay(session)
  )
    return undefined;
  return session.savedHistoryDisplay;
}
/** A refresh may retain already admitted rows for the same selection and lease.
 * It does not authorize dispatch, rehydrate data, or borrow a replacement lease. */
export function admittedDisplayLease(
  session: ConversationSession | undefined,
  { retention, captureSentSaveSelection }: ConversationSessionOptions,
  origin?: 'send' | 'report',
) {
  const selectionCurrent = captureSentSaveSelection?.();
  if (
    !session ||
    (!(origin && session.preparingSend) && !selectionCurrent) ||
    selectionCurrent?.() === false ||
    visibleSavedHistoryDisplay(session) === undefined
  )
    return;
  const lease = retention?.activeLease(session.id);
  if (!lease) return;
  const { id, version } = lease;
  const current = () => {
    const live = retention?.activeLease(session.id);
    return (
      live?.id === id &&
      live.version === version &&
      selectionCurrent?.() !== false
    );
  };
  return {
    current,
    withholdUnless(
      target: { id: string; version: number },
      withhold: () => void,
    ) {
      if (target.id !== id || target.version !== version || !current())
        withhold();
    },
  };
}
