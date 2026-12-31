import { useSyncExternalStore, type ReactNode } from 'react';
import { screen, within } from '@testing-library/react-native';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { OverviewConversationSurface } from '../OverviewConversationSurface';

/** The reply bubble of At a Glance over the conversation of the given card. */
export function VisitReplySurface({
  store,
  children,
}: {
  readonly store: ConversationSessions;
  readonly children: ReactNode;
}) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = snapshot.sessions.find(row => row.id === snapshot.activeId)!;
  return (
    <OverviewConversationSurface
      session={session}
      composer={null}
      mayShowReply
      onDismissError={() => store.dismissError(session.id)}
    >
      {children}
    </OverviewConversationSurface>
  );
}

/** What the person reads in both places. */
export function shownVisitFailure() {
  const card = within(screen.getByTestId('overview-artifact-visit-questions'));
  const bubble = screen.queryByTestId('overview-assistant-reply-bubble');
  return {
    card: card.queryByRole('alert')?.props.children as string | undefined,
    bubble: bubble
      ? within(bubble)
          .queryAllByText(/^/u)
          .map(node => node.props.children as string)
          .join(' | ')
      : undefined,
  };
}
