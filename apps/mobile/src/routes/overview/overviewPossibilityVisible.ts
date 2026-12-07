import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { Display } from './useOverviewPossibilityArtifact';

/** A read keeps a shown report until its own result settles; only a card
 * with nothing valid to show says it is loading (#3172). */
export const keepReady = (shown: Display): Display =>
  shown.state === 'ready' ? shown : { state: 'loading' };

/** Keep the same saved original visible while its data owner remains current. */
export function overviewPossibilityVisible({
  admitted,
  retained,
  display,
  active,
  session,
  phase,
  lease,
  sameKey,
  kept = false,
}: {
  admitted: boolean;
  retained: boolean;
  display: Display;
  active: boolean;
  session:
    | Pick<
        ConversationSession,
        | 'restoring'
        | 'modelSelectionPending'
        | 'modelSelectionFailed'
        | 'restoreFailed'
        | 'quarantined'
        | 'leaseRefreshRequired'
      >
    | undefined;
  phase: string | null | undefined;
  lease: unknown;
  sameKey: boolean;
  /** The shown report came from the conversation being read again. */
  kept?: boolean;
}): Display {
  if (!admitted && !retained) {
    if (!active) return { state: 'empty' };
    if (session?.restoring || session?.modelSelectionPending)
      return { state: 'loading' };
    // A failed selection is not a successful read with zero saved reports.
    if (
      session?.modelSelectionFailed ||
      session?.restoreFailed ||
      session?.quarantined ||
      session?.leaseRefreshRequired
    )
      return { state: 'error' };
    return { state: phase !== 'active' && lease ? 'loading' : 'empty' };
  }
  // possibilityOriginalCurrent answers only whether the same database and
  // session still own the report (never a later write), so a replaced owner
  // is reported rather than showing another owner's report.
  const owned =
    display.state === 'ready' &&
    display.detail.possibilityOriginalCurrent?.() === true;
  // While a read is in flight, the same conversation's shown report stays;
  // the read's own result replaces or removes it.
  if (!sameKey)
    return display.state === 'ready' && kept ? display : { state: 'loading' };
  return display.state === 'ready' && !owned ? { state: 'error' } : display;
}
