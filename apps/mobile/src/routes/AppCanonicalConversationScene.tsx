import type { ComponentProps, ReactNode } from 'react';
import { ConversationOverviewContent } from '../ragConversation/ConversationOverviewContent';
import { AppConversationScene } from './AppConversationScene';

/** Only the retained root slot carries Overview data into the shared Conversation scene. */
export function AppCanonicalConversationScene({
  dashboard,
  ...scene
}: ComponentProps<typeof AppConversationScene> & {
  readonly dashboard?: ReactNode;
}) {
  return (
    <ConversationOverviewContent.Provider
      value={
        dashboard
          ? { body: dashboard, ownership: scene.actions.ownership }
          : null
      }
    >
      <AppConversationScene {...scene} />
    </ConversationOverviewContent.Provider>
  );
}
