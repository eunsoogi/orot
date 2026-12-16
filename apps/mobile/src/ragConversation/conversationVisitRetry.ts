import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import type {
  ConversationSession,
  ConversationSender,
} from './conversationSessionTypes';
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
      goalQuestionId?: number;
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
    if (
      entries.get(id) !== attempt ||
      conversationEntryForSession(store, id) !== attempt.selected ||
      args[2]?.aborted
    )
      return { status: 'failure', kind: 'cancelled' } as const;
    const session = store.getSnapshot().sessions.find(item => item.id === id);
    const submitted = session?.messages.at(-1);
    attempt.responseId = session?.pendingMessage?.id;
    const result = await prepare(args[0], args[1], args[2], args[3], context);
    if (
      entries.get(id) === attempt &&
      !args[2]?.aborted &&
      result.status !== 'failure' &&
      result.status !== 'unavailable'
    ) {
      // A checked Visit clarification is a handoff to the next authored goal,
      // not a terminal answer or permission to run ordinary Conversation.
      if (
        result.status === 'insufficient' &&
        result.guidance === 'visit_goal'
      ) {
        // The terminal writer stamps the submitted row and its adjacent reply.
        // A reviewed opening may have used a different assistant message ID.
        if (submitted?.role === 'user') attempt.goalQuestionId = submitted.id;
        return result;
      }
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

/** Only the exact visible app-authored Visit clarification can own a reply.
 * Capture it before async composer preflight, then reprove before dispatch. */
export function captureVisitGoalContinuation(
  store: ConversationSessions,
  id: number,
  session: ConversationSession | undefined,
  prepare: ConversationScreenProps['prepareVisitQuestions'],
  isEntryCurrent?: () => boolean,
): ConversationSender | undefined {
  const selected = conversationEntryForSession(store, id);
  const attempt = pendingVisits.get(store)?.get(id);
  const reply = session?.messages.at(-1);
  const submittedRow = session?.messages.at(-2);
  if (
    attempt?.goalQuestionId === undefined ||
    attempt.selected !== selected ||
    reply?.role !== 'assistant' ||
    !reply.localClarification ||
    submittedRow?.role !== 'user' ||
    !submittedRow.localClarification ||
    submittedRow.id !== attempt.goalQuestionId
  )
    return;

  return (question, history, signal, observer) => {
    const snapshot = store.getSnapshot();
    const latest = snapshot.sessions
      .find(item => item.id === id)
      ?.messages.slice()
      .reverse()
      .find(message => message.role === 'assistant');
    if (
      signal?.aborted ||
      isEntryCurrent?.() === false ||
      snapshot.activeId !== id ||
      pendingVisits.get(store)?.get(id) !== attempt ||
      conversationEntryForSession(store, id) !== selected ||
      latest !== reply
    )
      return Promise.resolve({ status: 'failure', kind: 'cancelled' });
    if (!prepare)
      return Promise.resolve({ status: 'failure', kind: 'unavailable' });
    return visitPreparationSender(store, id, prepare, attempt.context)(
      question,
      history,
      signal,
      observer,
    );
  };
}

/** Restart a visible turn, retaining the Visit preparer and the origin of a stalled lookup. */
export function restartConversationMessage(
  store: ConversationSessions,
  id: number,
  send: ConversationScreenProps['onSend'],
  prepare: ConversationScreenProps['prepareVisitQuestions'],
  isCurrent: (() => boolean) | undefined,
  question: import('./conversationRequestStart').ExplicitQuestion,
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
    typeof question === 'string' &&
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
  const origin =
    typeof question === 'object'
      ? question.failedQuestion.lookupRetry?.origin
      : 'shortcut';
  return store.sendPrompt(
    id,
    question,
    entryIntentSender(store, id, send, origin),
  );
}
