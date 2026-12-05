import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { Display } from './useOverviewPossibilityArtifact';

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
  if (!sameKey) return { state: 'loading' };
  // possibilityOriginalCurrent answers only whether the same database and
  // session still own the report (never a later write), so a replaced owner
  // is reported rather than showing another owner's report.
  return display.state === 'ready' &&
    display.detail.possibilityOriginalCurrent?.() !== true
    ? { state: 'error' }
    : display;
}
