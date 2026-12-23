import { useEffect } from 'react';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

/** Finish a Send that started while an earlier conversation was shown, from
 * the composer that now owns the text and the photos. */
export function useCarriedConversationSend(input: {
  readonly session: ConversationSession;
  readonly store: ConversationSessions;
  readonly isEntryCurrent?: () => boolean;
  readonly photo: boolean;
  readonly send: () => void;
  readonly steer?: () => void;
}) {
  const { session, store, isEntryCurrent, photo, send, steer } = input;
  const carried = Boolean(session.carriedSend);
  useEffect(() => {
    if (!carried) return;
    store.finishCarriedSend(session.id, {
      current: isEntryCurrent?.() ?? true,
      photo,
      send,
      steer,
    });
  }, [carried, store, session.id, isEntryCurrent, photo, send, steer]);
}
