import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

export function titleSession(): ConversationSession {
  return {
    id: 1,
    title: 'Synthetic conversation',
    createdAt: '2035-01-01T00:00:00Z',
    draft: '',
    busy: false,
    error: '',
    messages: [],
    pendingMessage: null,
  };
}
