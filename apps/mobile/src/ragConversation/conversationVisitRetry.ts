import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import { conversationEntryForSession } from './useConversationEntryIntent';
import { nominateCompletedVisitEntry } from './completedVisitEntry';
import { entryIntentSender } from './entryIntentSender';

export const pendingVisits = new WeakMap<
  ConversationSessions,
  Map<
    number,
    {
      context: ConversationEntryContext;
      selected: ConversationEntryContext | undefined;
      responseId?: number;
    }
  >
>();

/** Keep the operation identity until preparation succeeds, including cancellation and edited retries. */
export function visitPreparationSender(
  store: ConversationSessions,
  id: number,
  prepare: NonNullable<ConversationScreenProps['prepareVisitQuestions']>,
  context: ConversationEntryContext,
  previousResponseId?: number,
) {
  let pending = pendingVisits.get(store);
  if (!pending) {
    pending = new Map();
    pendingVisits.set(store, pending);
  }
  const entries = pending;
  const attempt: NonNullable<ReturnType<typeof entries.get>> = {
    context,
    selected: conversationEntryForSession(store, id),
    // An explicit restart can fail protected preflight without replacing the visible turn.
    responseId: previousResponseId,
  };
  entries.set(id, attempt);
  return async (
    ...args: Parameters<
      NonNullable<ConversationScreenProps['prepareVisitQuestions']>
    >
  ) => {
    if (entries.get(id) === attempt)
      attempt.responseId = store
        .getSnapshot()
        .sessions.find(item => item.id === id)?.pendingMessage?.id;
    const result = await prepare(args[0], args[1], args[2], args[3], context);
    if (
      entries.get(id) === attempt &&
      !args[2]?.aborted &&
      result.status !== 'failure' &&
      result.status !== 'unavailable'
    ) {
      if (result.status === 'answer' && result.visitQuestions)
        nominateCompletedVisitEntry(
          store,
          id,
          context,
          args[3]?.retentionRequestId,
          result.visitQuestions.appointment.id,
        );
      entries.delete(id);
    }
    return result;
  };
}

/** Restart a specifically interrupted Visit response via its original explicit preparer. */
export function restartConversationMessage(
  store: ConversationSessions,
  id: number,
  send: ConversationScreenProps['onSend'],
  prepare: ConversationScreenProps['prepareVisitQuestions'],
  isCurrent: (() => boolean) | undefined,
  question: string,
) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === id);
  if (
    snapshot.activeId !== id ||
    isCurrent?.() === false ||
    session?.busy ||
    session?.preparingSend
  )
    return;
  const attempt = pendingVisits.get(store)?.get(id);
  const response = session?.messages.at(-1);
  if (
    attempt?.responseId !== undefined &&
    response?.id === attempt.responseId
  ) {
    if (!prepare || attempt.selected !== conversationEntryForSession(store, id))
      return;
    return store.sendPrompt(
      id,
      question,
      visitPreparationSender(
        store,
        id,
        prepare,
        attempt.context,
        attempt.responseId,
      ),
      attempt.responseId,
    );
  }
  return store.sendPrompt(id, question, entryIntentSender(store, id, send));
}
