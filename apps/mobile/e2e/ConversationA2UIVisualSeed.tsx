import { useEffect, useRef } from 'react';
import { useConversationSessions } from '../src/ragConversation/ConversationSessionsContext';
import { sendSyntheticConversation } from './conversationVisualFixture';

/** Seed one completed turn without coupling the reply probe to keyboard geometry. */
export function ConversationA2UIVisualSeed() {
  const sessions = useConversationSessions();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    sessions.setDraft(1, 'a2ui-probe');
    sessions.send(1, sendSyntheticConversation);
  }, [sessions]);
  return null;
}
