import { createContext, useContext } from 'react';
import type { SingleAnswerDeletionTarget } from '../storage/singleAnswerDeletion';
import type { VoiceCallDeletionTarget } from '../storage/voiceCallDeletion';

export type ConversationDeletionHandlers = Readonly<{
  onDeleteAnswer?: (target: SingleAnswerDeletionTarget) => void;
  onDeleteCall?: (target: VoiceCallDeletionTarget) => void;
  onRequestDeleteSession?: (sessionId: string) => void;
}>;

/**
 * Optional handlers supplied by Conversation hosts for explicit destructive
 * actions on completed ordinary answers, ended voice calls, and whole sessions.
 */
export const ConversationDeletionContext = createContext<
  ConversationDeletionHandlers | undefined
>(undefined);

export function useConversationDeletionHandlers() {
  return useContext(ConversationDeletionContext);
}
