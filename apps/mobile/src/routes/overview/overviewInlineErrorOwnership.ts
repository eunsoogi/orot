import {
  createContext,
  useContext,
  useLayoutEffect,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { Appointment } from '@orot/domain';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import {
  possibilityErrorKind,
  type ConversationErrorKind,
} from '../../ragConversation/conversationError';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  matchesOverviewVisitFailure,
  overviewVisitFailureFingerprint,
} from '../../ragConversation/conversationVisitQuestions';
import { latestOverviewDisplayMessage } from '../../ragConversation/overviewLiveConversationTurn';

export type InlineErrorOwner = {
  readonly owner: number;
  readonly kind: 'possibilities';
};

/** Allows an inline report surface to claim error display so floating overlays never cover visible reports. */
export const OverviewInlineErrorContext = createContext<
  Dispatch<SetStateAction<InlineErrorOwner | undefined>> | undefined
>(undefined);

export type PossibilityInlineError = Readonly<{
  text: string;
  kind: ConversationErrorKind;
  dismiss: () => void;
}>;

/** Return session ownership and any inline error owned by Disease Possibility requests. */
export function possibilityInlineErrorState(
  store: ConversationSessions,
  session: ConversationSession | undefined,
  hasRetryRollback: boolean,
): {
  readonly sessionId: number | undefined;
  readonly requestError: PossibilityInlineError | undefined;
} {
  const sessionId = session?.id;
  if (!session || hasRetryRollback)
    return { sessionId, requestError: undefined };
  const text = session.error.trim();
  if (!text || session.errorSurface)
    return { sessionId, requestError: undefined };
  // Only a named error of a possibility request belongs beside its report.
  const kind = possibilityErrorKind(session);
  if (!kind) return { sessionId, requestError: undefined };
  return {
    sessionId,
    requestError: {
      text,
      kind,
      dismiss: () => store.dismissError(session.id),
    },
  };
}

/** Register this mounted artifact as the single inline error owner for its session. */
export function useOverviewInlineErrorOwner(
  sessionId: number | undefined,
  active: boolean,
): boolean {
  const publish = useContext(OverviewInlineErrorContext);
  useLayoutEffect(() => {
    if (!active || sessionId === undefined || !publish) return;
    const owner: InlineErrorOwner = { owner: sessionId, kind: 'possibilities' };
    publish(owner);
    return () => publish(current => (current === owner ? undefined : current));
  }, [active, sessionId, publish]);
  return Boolean(publish);
}

export type OverviewActiveVisit = {
  readonly owner: number;
  readonly appointmentId?: string;
  readonly appointmentFingerprint?: string;
};

/** Lets the floating avatar reply scope visit failures to the currently displayed visit revision. */
export const OverviewActiveVisitContext = createContext<
  Dispatch<SetStateAction<OverviewActiveVisit | undefined>> | undefined
>(undefined);

/** Publishes the active visit revision and clears stale failures after edits, switches, or new turns. */
export function useOverviewVisitFailureScope(input: {
  readonly active: boolean;
  readonly pending: boolean;
  readonly appointment: Appointment | null;
  readonly session: ConversationSession | undefined;
  readonly store: ConversationSessions;
}) {
  const { active, pending, appointment, session, store } = input;
  const sessionId = session?.id;
  const appointmentId = appointment?.id;
  const visitFingerprint = appointment
    ? overviewVisitFailureFingerprint(appointment)
    : undefined;
  const latestDisplayId = session
    ? (latestOverviewDisplayMessage(session)?.id ?? null)
    : null;
  const publish = useContext(OverviewActiveVisitContext);
  useLayoutEffect(() => {
    if (!active || sessionId === undefined || !publish) return;
    const owner: OverviewActiveVisit = {
      owner: sessionId,
      appointmentId,
      appointmentFingerprint: visitFingerprint,
    };
    publish(owner);
    return () => publish(current => (current === owner ? undefined : current));
  }, [active, appointmentId, publish, sessionId, visitFingerprint]);
  const retainedFailure = matchesOverviewVisitFailure(
    session?.overviewVisitFailure,
    {
      latestMessageId: latestDisplayId,
      appointment: {
        appointmentId,
        appointmentFingerprint: visitFingerprint,
      },
    },
  )
    ? session?.overviewVisitFailure?.text
    : undefined;
  const hasStoredFailure = Boolean(session?.overviewVisitFailure);
  useLayoutEffect(() => {
    // Do not clear on unmount so remounting the same visit preserves its alert.
    if (
      active &&
      !pending &&
      sessionId !== undefined &&
      hasStoredFailure &&
      !retainedFailure
    )
      store.setOverviewVisitFailure(sessionId, undefined);
  }, [active, hasStoredFailure, pending, retainedFailure, sessionId, store]);
  return { visitFingerprint, latestDisplayId, retainedFailure };
}
