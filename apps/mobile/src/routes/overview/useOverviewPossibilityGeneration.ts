import { AppState } from 'react-native';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { immediateConversationChoices } from '../../ragConversation/immediateConversationChoices';
import {
  canSelectConversationChoice,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { useOverviewWidgetActionProgress } from './useOverviewWidgetActionProgress';

/** Generation remains bound to the exact selected active request owner. */
export function useOverviewPossibilityGeneration({
  store,
  session,
  lease,
  admitted,
  isCurrent,
  actionsCurrent,
  send,
}: {
  store: ConversationSessions;
  session: ConversationSession | undefined;
  lease: Readonly<{ id: string; version: number }> | null | undefined;
  admitted: boolean;
  isCurrent: () => boolean;
  actionsCurrent?: () => boolean;
  send?: ConversationScreenProps['onSend'];
}) {
  const generation = useOverviewWidgetActionProgress(session?.id);
  const canCreate = Boolean(
    admitted &&
    actionsCurrent?.() !== false &&
    send &&
    lease &&
    session &&
    !session.dailyReport &&
    canSelectConversationChoice(store, session),
  );
  const create = () => {
    if (!canCreate || !send || !session || !lease) return;
    const current = () => {
      const attached = store.savedReportLease(session.id);
      return (
        isCurrent() &&
        actionsCurrent?.() !== false &&
        AppState.currentState === 'active' &&
        store.ownsActiveSession(session.id) &&
        attached?.id === lease.id &&
        attached.version === lease.version &&
        !store.getSnapshot().sessions.find(row => row.id === session.id)
          ?.dailyReport
      );
    };
    immediateConversationChoices(
      store,
      session.id,
      {
        possibilities: () => {
          selectConversationChoice(store, 'possibilities', current);
        },
      },
      send,
      undefined,
      current,
      operation => generation.observe(session.id, operation),
    )?.possibilities?.();
  };
  return {
    canCreate,
    create,
    busy: generation.busy,
    blocked: canCreate ? undefined : possibilityCreateBlocked(store, session),
  };
}

/** Why the live conversation itself cannot take a new request now, so the
 * disabled button explains its recovery. Undefined while nothing the user can
 * act on blocks it (no session yet, or the route is not in front). */
export function possibilityCreateBlocked(
  store: ConversationSessions,
  session: ConversationSession | undefined,
): 'conversation' | 'busy' | undefined {
  if (!session || session.dailyReport) return undefined;
  // The same session states that make the widget unavailable; the
  // conversation screen owns their retry.
  if (
    session.modelSelectionFailed ||
    session.restoreFailed ||
    session.quarantined ||
    session.leaseRefreshRequired
  )
    return 'conversation';
  if (session.modelSelectionPending || session.restoring) return undefined;
  return canSelectConversationChoice(store, session) ? undefined : 'busy';
}
