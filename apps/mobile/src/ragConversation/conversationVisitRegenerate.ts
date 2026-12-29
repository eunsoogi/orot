import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { DisplayMessage } from './ConversationMessage';
import { visitPreparationSender } from './conversationVisitDispatch';
import { newestStoredVisitTurn } from './storedVisitCard';
import { t } from '../i18n';

/** Start a separate turn without replacing a composer draft or an existing review. */
export function regenerateVisitQuestions(input: {
  store: ConversationSessions;
  sessionId: number;
  message: DisplayMessage;
  prepare?: ConversationScreenProps['prepareVisitQuestions'];
}) {
  const { store, sessionId, message, prepare } = input;
  const current = store
    .getSnapshot()
    .sessions.find(item => item.id === sessionId);
  // A stored card has no live message to restart from. Its stored turn names
  // the question and the visit; the draft of the composer stays as it is.
  if (message.savedHistoryDisplayOnly && message.archivedVisitBookmark) {
    const turn = newestStoredVisitTurn(current, message.archivedVisitBookmark);
    if (!prepare || !turn || current?.busy || current?.preparingSend) return;
    store
      .sendPrompt(
        sessionId,
        turn.question,
        visitPreparationSender(store, sessionId, prepare, {
          intent: 'visit-questions',
          entryKey: `stored-visit:${turn.id}`,
          appointmentId: turn.appointmentId,
        }),
      )
      .catch(() => {});
    return;
  }
  const index =
    current?.messages.findIndex(item => item.id === message.id) ?? -1;
  const question = current?.messages
    .slice(0, index)
    .reverse()
    .find(item => item.role === 'user')?.content;
  if (
    !prepare ||
    !current ||
    current.busy ||
    current.draft ||
    !question ||
    !message.visitQuestions
  ) {
    store.setError(
      sessionId,
      t('visitQuestions.conversation.regenerate.pendingMessage'),
    );
    return;
  }
  store.setDraft(sessionId, question);
  store
    .send(
      sessionId,
      visitPreparationSender(store, sessionId, prepare, {
        intent: 'visit-questions',
        entryKey: message.visitQuestions!.review.ownerKey,
        appointmentId: message.visitQuestions!.appointment.id,
      }),
    )
    .catch(() => {});
}

export function bindVisitQuestionRenderer(
  render: ConversationScreenProps['renderVisitQuestions'],
  store: ConversationSessions,
  sessionId: number,
  prepare: ConversationScreenProps['prepareVisitQuestions'],
) {
  if (!render) return undefined;
  return (message: DisplayMessage) =>
    render(message, sessionId, store, () =>
      regenerateVisitQuestions({ store, sessionId, message, prepare }),
    );
}
