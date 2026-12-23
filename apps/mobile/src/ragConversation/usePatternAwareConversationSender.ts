import { useContext, useMemo } from 'react';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { ConversationHealthPatternCapture } from './ConversationComposerFocus';

/** Attach only the exact currently displayed offer to an existing explicit Send. */
export function usePatternAwareConversationSender(
  send: ConversationScreenProps['onSend'],
) {
  const capture = useContext(ConversationHealthPatternCapture);
  return useMemo((): ConversationScreenProps['onSend'] => {
    if (!capture) return send;
    return (question, history, signal, observer, entry) => {
      const turn =
        observer?.inputOrigin === 'composer' &&
        !observer.photoInput &&
        !observer.selectedLocalFile &&
        !observer.selectedHealthRecords
          ? capture.current?.()
          : undefined;
      return send(
        question,
        history,
        signal,
        turn ? { ...observer, healthPatternComposerTurn: turn } : observer,
        entry,
      );
    };
  }, [capture, send]);
}
