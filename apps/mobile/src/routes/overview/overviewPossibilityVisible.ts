import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { selectionSettledWithoutLease } from './selectionSettledWithoutLease';
import type {
  Display,
  Inputs,
  ShownOwner,
} from './overviewPossibilityArtifactTypes';

/** A read keeps a shown report until its own result settles; only a card
 * with nothing valid to show says it is loading (#3172). */
export const keepReady = (shown: Display): Display =>
  shown.state === 'ready' ? shown : { state: 'loading' };

/** A re-read keeps the same conversation's report only while its database,
 * data owner and route stay current; the read replaces or removes it. */
export function isPossibilityKept(
  sameKey: boolean,
  sessionId: number | undefined,
  {
    shown,
    isCurrentDatabase,
    ownsData,
    isCurrent,
  }: {
    shown: ShownOwner | undefined;
    isCurrentDatabase: Inputs['isCurrentDatabase'];
    ownsData: () => boolean;
    isCurrent: () => boolean;
  },
) {
  return (
    !sameKey &&
    sessionId !== undefined &&
    shown?.sessionId === sessionId &&
    isCurrentDatabase(shown.database) &&
    ownsData() &&
    isCurrent()
  );
}

/** #3150: a saved report is read and shown whatever the model selection
 * does. A request that is preparing or failed to prepare a model blocks only
 * new requests; it never clears a saved read (or its failure and reload).
 * Without a saved-report lease there is nothing to read, and the selection
 * state is what the card reports. */
export function possibilityGate(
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
    | undefined,
  leaseId: string | undefined,
) {
  const modelUnready = Boolean(
    session?.modelSelectionPending || session?.modelSelectionFailed,
  );
  const unavailable = Boolean(
    session?.quarantined ||
    session?.restoring ||
    session?.restoreFailed ||
    session?.leaseRefreshRequired ||
    (modelUnready && !leaseId),
  );
  // #3260: no lease is coming, so the card's own result is final.
  const done = selectionSettledWithoutLease(session, leaseId);
  return { modelUnready, unavailable, done };
}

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
  // While a read is in flight, a kept report (same conversation, current data
  // owner and route) stays; the read's own result replaces or removes it.
  if (!sameKey)
    return display.state === 'ready' && kept ? display : { state: 'loading' };
  return display.state === 'ready' && !owned ? { state: 'error' } : display;
}
