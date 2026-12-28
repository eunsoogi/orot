import {
  createContext,
  useContext,
  useLayoutEffect,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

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
  kind: 'generation' | 'save';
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
  // Isolate ordinary chat failures so they never bleed onto a visible Disease Possibility report.
  if (session.errorIntent === 'conversation')
    return { sessionId, requestError: undefined };
  return {
    sessionId,
    requestError: {
      text,
      kind: session.errorKind ?? 'generation',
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
