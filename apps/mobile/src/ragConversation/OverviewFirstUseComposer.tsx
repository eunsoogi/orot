import { createContext, type ReactNode } from 'react';
import { conversationComposerDisabled } from './conversationComposerDisabled';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

export const OverviewFirstUseComposerContext = createContext<{
  readonly canInsert: boolean;
  readonly insert: (question: string) => void;
  readonly providerSelection?: ReactNode;
} | null>(null);

/** Examples write only to the current composer. Dispatch and consent stay behind Send. */
export function OverviewFirstUseComposer({
  store,
  session,
  isCurrent,
  providerSelection,
  children,
}: {
  readonly store: ConversationSessions;
  readonly session: ConversationSession;
  readonly isCurrent?: () => boolean;
  readonly providerSelection?: ReactNode;
  readonly children: ReactNode;
}) {
  const canInsert = (value: ConversationSession) =>
    !value.draft && !value.busy && !conversationComposerDisabled(value);
  return (
    <OverviewFirstUseComposerContext.Provider
      value={{
        canInsert: canInsert(session),
        providerSelection,
        insert(question) {
          const snapshot = store.getSnapshot();
          const current = snapshot.sessions.find(
            value => value.id === snapshot.activeId,
          );
          // Recheck the live draft so an older rendered button cannot overwrite new typing.
          if (
            isCurrent?.() !== false &&
            current?.id === session.id &&
            canInsert(current)
          )
            store.setDraft(current.id, question);
        },
      }}
    >
      {children}
    </OverviewFirstUseComposerContext.Provider>
  );
}
