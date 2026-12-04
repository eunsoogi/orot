import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { Display } from './useOverviewPossibilityArtifact';

/** Allow an already-admitted original to park inside its native protection surface. */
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
  return display.state === 'ready' &&
    !retained &&
    display.detail.possibilityOriginalCurrent?.() !== true
    ? { state: 'error' }
    : display;
}
