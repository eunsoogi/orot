import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSession } from './conversationSessionTypes';
import { conversationEntryForSession } from './useConversationEntryIntent';
import { releaseFailedReportEntry } from './attemptedPossibilityEntry';
import {
  captureVisitGoalContinuation,
  pendingVisits,
  visitPreparationSender,
} from './conversationVisitRetry';
export { visitPreparationSender } from './conversationVisitRetry';
import { releaseCompletedVisitEntry } from './completedVisitEntry';
import { entryIntentSender } from './entryIntentSender';
import {
  allowReportConversationLease,
  markOverviewVisitSender,
} from './reportConversationSender';
import {
  allowWarmConversationSender,
  isWarmConversationSender,
} from './warmConversationSender';
import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import type { TreatmentConversationSender } from '../treatmentContext/treatmentConversationSender';

function currentVisitCard(session?: ConversationSession) {
  const message = session?.messages
    .slice()
    .reverse()
    // Plain replies can sit beside the live card without replacing its target.
    // A newer template, interrupted result, or historical boundary ends that context.
    .find(
      item =>
        item.role === 'assistant' &&
        (item.visitQuestions ||
          item.visitQuestionsUnavailable ||
          item.healthSummary ||
          item.dailyReport ||
          item.committedPossibilityOriginal ||
          item.directPhotoReply ||
          item.incomplete ||
          item.completion === 'partial' ||
          item.restoredHistory ||
          item.savedHistoryDisplayOnly),
    );
  if (
    !message?.retainedTurnId ||
    !message.visitQuestions ||
    message.restoredHistory ||
    message.savedHistoryDisplayOnly ||
    message.visitQuestions.restoredFromSnapshot ||
    message.incomplete ||
    message.completion === 'partial' ||
    message.visitQuestionsUnavailable
  )
    return undefined;
  return message;
}

/** Explicit treatment actions use their own validated sender, never text-based routing. */
export function sendExplicitTreatmentMessage(
  store: ConversationSessions,
  id: number,
  sender: TreatmentConversationSender,
) {
  return store.send(id, (_question, _history, signal) =>
    dispatchExplicitTreatmentAction(sender, signal),
  );
}

/** Local safety inputs and results stay outside the ordinary conversation history. */
export function dispatchExplicitTreatmentAction(
  sender: TreatmentConversationSender,
  signal?: AbortSignal,
) {
  return sender('', [], signal);
}

/** Disable the explicit entry action while the session cannot safely accept a turn. */
export function canStartExplicitVisitPreparation(
  session: ConversationSession,
  context: ConversationEntryContext | undefined,
  prepare: ConversationScreenProps['prepareVisitQuestions'],
): boolean {
  return Boolean(
    prepare &&
    context?.intent === 'visit-questions' &&
    session.entryPrompt?.trim() &&
    !session.busy &&
    !session.restoring &&
    !session.retryingSave &&
    !(session.restoreAfterRetry && session.unsavedCount) &&
    !session.restoreFailed &&
    !session.quarantined &&
    !session.dailyReport &&
    !context.dailyReport,
  );
}

/** Start preparation within the session that owns the selected visit context. */
export function startExplicitVisitPreparation(
  store: ConversationSessions,
  id: number,
  prepare: ConversationScreenProps['prepareVisitQuestions'],
  quickChoice = false,
) {
  const session = store.getSnapshot().sessions.find(item => item.id === id);
  const context = conversationEntryForSession(store, id);
  if (
    !session ||
    !context ||
    !prepare ||
    !canStartExplicitVisitPreparation(session, context, prepare)
  )
    return;
  const send = quickChoice ? store.sendQuickPrompt : store.sendPrompt;
  const sender = visitPreparationSender(store, id, prepare, context);
  if (quickChoice && context.directOverviewVisitRequest === true) {
    allowReportConversationLease(sender);
    markOverviewVisitSender(sender);
  }
  return send(id, session.entryPrompt!, sender);
}

/** Resolve entry intent at send time so a different session cannot inherit it. */
export function sendConversationMessage(
  store: ConversationSessions,
  id: number,
  onSend: ConversationScreenProps['onSend'],
  prepare?: ConversationScreenProps['prepareVisitQuestions'],
  isEntryCurrent?: (() => boolean) & { routeOwnsDraft?: () => boolean },
) {
  const session = store.getSnapshot().sessions.find(item => item.id === id);
  const priorVisit = prepare ? currentVisitCard(session) : undefined;
  if (
    priorVisit &&
    session?.draft.trim() &&
    !session.busy &&
    isEntryCurrent?.() !== false &&
    store.getSnapshot().activeId === id &&
    store.photoDrafts.get(id).status === 'empty' &&
    !pendingVisits.get(store)?.has(id)
  )
    releaseCompletedVisitEntry(store, id, priorVisit.retainedTurnId);
  const released =
    Boolean(session?.draft.trim()) &&
    isEntryCurrent?.() !== false &&
    releaseFailedReportEntry(store, id);
  const selectedAtSend = conversationEntryForSession(store, id);
  const sendEntry = entryIntentSender(store, id, onSend, 'composer');
  const visitGoal = captureVisitGoalContinuation(
    store,
    id,
    session,
    prepare,
    isEntryCurrent,
  );
  if (
    session &&
    (!selectedAtSend || selectedAtSend.intent === 'conversation') &&
    (released || !session.entryIntent) &&
    !pendingVisits.get(store)?.has(id) &&
    isWarmConversationSender(sendEntry)
  ) {
    // The day and entry owner belong to the send, never to the model output or a delayed response.
    const today = todayIdentity();
    const sameEntry = () =>
      store.getSnapshot().activeId === id &&
      conversationEntryForSession(store, id) === selectedAtSend &&
      (!priorVisit ||
        currentVisitCard(
          store.getSnapshot().sessions.find(item => item.id === id),
        ) === priorVisit);
    return store.send(
      id,
      allowWarmConversationSender((question, history, signal, observer) =>
        sendEntry(question, history, signal, {
          ...observer,
          modelTemplateAdmission: {
            today,
            prepareVisit: prepare,
            ...(priorVisit && priorVisit.visitQuestions
              ? {
                  visitFollowup: {
                    appointmentId: priorVisit.visitQuestions.appointment.id,
                  },
                }
              : {}),
            current: () =>
              !signal?.aborted && (isEntryCurrent?.() ?? true) && sameEntry(),
            retainedRouteCurrent: () =>
              !signal?.aborted &&
              isEntryCurrent?.routeOwnsDraft?.() === true &&
              sameEntry(),
          },
        }),
      ),
    );
  }
  return store.send(id, (question, history, signal, observer) => {
    if (observer?.photoInput)
      return sendEntry(question, history, signal, observer);
    if (session?.dailyReport) {
      pendingVisits.get(store)?.delete(id);
      return sendEntry(question, history, signal, observer);
    }
    if (visitGoal) return visitGoal(question, history, signal, observer);
    const pending = pendingVisits.get(store);
    const selected = conversationEntryForSession(store, id);
    // A newer in-place choice must not inherit a failed visit operation's retry sender.
    if (pending?.get(id) && pending.get(id)?.selected !== selected)
      pending.delete(id);
    const context = pending?.get(id)?.context ?? selected;
    if (
      prepare &&
      context &&
      pending?.get(id) &&
      pending.get(id)?.goalQuestionId === undefined
    )
      return visitPreparationSender(store, id, prepare, context)(
        question,
        history,
        signal,
        observer,
        context,
      );
    return sendEntry(question, history, signal, observer);
  });
}

/** The session already exposes dispatch failures; UI event handlers must not leave rejected promises. */
export function dispatchConversationMessage(
  ...args: Parameters<typeof sendConversationMessage>
) {
  return sendConversationMessage(...args).catch(() => {});
}
