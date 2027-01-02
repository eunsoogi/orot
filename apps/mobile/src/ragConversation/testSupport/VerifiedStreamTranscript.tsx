import { useSyncExternalStore } from 'react';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationHistory } from '../ConversationHistory';
import type { ConversationSessions } from '../conversationSessions';

// Mount the active session, including live activity and accessible source actions.
export function Transcript({
  store,
  onOpenSource = jest.fn(),
}: {
  store: ConversationSessions;
  onOpenSource?: jest.Mock;
}) {
  const { sessions, activeId } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  );
  const session = sessions.find(s => s.id === activeId)!;
  return (
    // Reduce Motion settles AiResponseText's decorative fade-in immediately in host tests.
    <NavigationMotionContext.Provider value>
      <ConversationHistory
        messages={session.messages}
        pendingMessage={session.pendingMessage}
        requestSessionId={session.id}
        requestActivity={session.requestActivity}
        sessionId={session.id}
        error={session.error}
        onOpenSource={onOpenSource}
        onLinkError={jest.fn()}
      />
    </NavigationMotionContext.Provider>
  );
}
