import type { ReturnedInput } from './conversationReturnedInput';
import { beginWarmDispatchTurn as beginTurn } from './conversationWarmDispatchReservation';
import { hasShownUnsavedAnswer } from './conversationShownAnswerExpiry';
import { reportFenceFailure } from './hasUncommittedTurn';
import * as finish from './finishConversationLiveRequest';
import { liveConversationObservers } from './conversationLiveObservers';
import { createConversationFileTurnRetention as createFileTurn } from './conversationFileTurnRetention';
import { createConversationOrdinaryMemoryOwner } from './conversationOrdinaryMemoryOwner';
import { createConversationSteeringOwner } from './conversationSteeringOwner';
import { createConversationColdRequest } from './conversationColdRequest';
import * as turnActivity from './conversationTurnActivity';
import * as activityMod from './conversationActivity';
import { createConversationRequestDisposal } from './conversationRequestDisposal';
import { conversationHistoryPayload } from './conversationHistoryPayload';
import { publishConversationAnswer } from './conversationDailyReportMemoryJobs';
import * as requestStart from './conversationRequestStart';
import { ownsOutcome, acceptMedia } from './conversationOutcomeOwnership';
import { createConversationRequestSaveRecovery } from './conversationRequestSaveRecovery';
import { createConversationRequestLifetime } from './conversationRequestLifetime';
import { startConversationRetainedRequest as startRetainedRequest } from './conversationPhotoRequestStart';
import type { createConversationRequestPreview as requestPreview } from './conversationRequestPreview';
import { bindConversationPreview as bindPreview } from './conversationPreviewSetup';
import {
  createRetainConversationPartial as retainPartialFor,
  createConversationStopHandler,
} from './conversationStoppedTurn';
import { conversationFailureReporter as failureReporter } from './conversationFailedPrompt';
import type * as S from './conversationSessionTypes';
export function createConversationSessionRequests(
  find: (id: number) => S.ConversationSession,
  update: (id: number, change: Partial<S.ConversationSession>) => void,
  conversationScope: (id: number) => string,
  retention?: S.ConversationSessionOptions['retention'],
  execution?: S.ConversationSessionOptions['execution'],
  photo?: Parameters<typeof startRetainedRequest>[0]['photo'],
  cold?: S.ConversationSessionOptions['coldResume'],
  memoryPort?: S.ConversationSessionOptions['ordinaryMemory'],
  activeSelection?: (id: number) => number | undefined,
  retryFailedHistory?: (id: number) => Promise<void>,
) {
  const steering = createConversationSteeringOwner(find, update);
  const app = { execution, activeSelection, find, update, retryFailedHistory };
  const ordinaryMemory = createConversationOrdinaryMemoryOwner(memoryPort, app);
  let messageId = 0;
  const saveRecovery = createConversationRequestSaveRecovery(update, find);
  const controllers = new Map<number, AbortController>();
  const pendingTurns = new Map<number, S.PendingTurn>();
  const snapshots = new Map<number, activityMod.ConversationActivityTracker>();
  const activities = new Map<number, turnActivity.ConversationTurnActivity>();
  const lifetime = createConversationRequestLifetime({
    execution,
    pauseState: (id, continueWorkflow) => update(id, { continueWorkflow }),
    interrupt: id => cancel(id, false, 'interrupted'),
    acceptNativeExpiry: id =>
      !hasShownUnsavedAnswer(pendingTurns.get(id), find(id)),
    reportFenceFailure: id =>
      reportFenceFailure(pendingTurns.get(id), find(id), change =>
        update(id, change),
      ),
  });
  const retainPartial = retainPartialFor(find, update, () => ++messageId);
  const ownership = {
    ...app,
    conversationScope,
    cold,
    retention,
    controllers,
    pendingTurns,
    activities,
    snapshots,
    lifetime,
    saveRecovery,
    steering,
    ordinaryMemory,
  };
  const preparePreview = bindPreview(find, update);
  const stop = createConversationStopHandler({ ...ownership, retainPartial });
  const cancel = (...args: Parameters<typeof stop>) => {
    ordinaryMemory.discardRequest(args[0]);
    return stop(...args);
  };
  return {
    cancel,
    steer(id: number) {
      ordinaryMemory.discardRequest(id);
      return steering.submit(id);
    },
    clearSteering: steering.clear,
    reserveUserMessageId: () => ++messageId,
    discardOpenings: saveRecovery.discardOpenings,
    awaitsSave: saveRecovery.awaitsSave,
    ...createConversationRequestDisposal(ownership),
    async send(
      id: number,
      onSend: S.ConversationSender,
      explicitQuestion?: requestStart.TurnPrompt,
      hasPhoto = false,
      onOwner?: (cancel: () => boolean) => void,
      visitRetryOf?: number,
      currentFileDraft?: S.PendingTurn['localFileDraft'],
      returnedInput?: ReturnedInput,
    ) {
      const session = find(id);
      const start = requestStart.prepareConversationRequest(
        session,
        () => ++messageId,
        explicitQuestion,
        hasPhoto,
        currentFileDraft,
      );
      if (!start) return;
      const { request, responseId, copy } = start;
      const currentFile = Boolean(request.localFileDraft);
      const { question, userMessageId } = request;
      const fail = failureReporter(find, update, request, retainPartial, id);
      const history = conversationHistoryPayload(session.messages, question);
      const { controller, snapshot, memory, current } =
        requestStart.beginConversationRequestOwner(ownership, {
          id,
          start,
          onOwner,
          cancel,
          returnedInput,
        });
      const completion = { memoryShown: false, ended: false };
      let activity: turnActivity.ConversationTurnActivity | undefined;
      let retained: Awaited<ReturnType<typeof beginTurn>>;
      let preview: ReturnType<typeof requestPreview> | undefined;
      let photoInput: Awaited<ReturnType<typeof startRetainedRequest>>;
      try {
        retained =
          retention && !currentFile
            ? await beginTurn(retention, id, controller.signal, onSend)
            : undefined;
        returnedInput?.attach(retained);
        if (current() && (retained || hasPhoto))
          photoInput = await startRetainedRequest({
            id,
            question,
            controller,
            turn: retained,
            retention,
            lifetime,
            photo: photo ? { ...photo, requested: hasPhoto } : undefined,
          });
        if (!current()) return;
        snapshot.waiting();
        update(id, { requestActivity: snapshot.getSnapshot() });
        preview = preparePreview(id, retained, current, request);
        activity = turnActivity.createConversationTurnActivity({
          id,
          userMessageId,
          request,
          responseId,
          find,
          update,
          current,
          retained,
          activity: snapshot,
          activityChanged: activityMod.activityNotifier(
            current,
            update,
            id,
            snapshot,
          ),
        });
        activities.set(id, activity);
        const fileTurn = createFileTurn(ownership, id, request, current);
        const outcome = await onSend(question, history, controller.signal, {
          ...liveConversationObservers(ownership, {
            id,
            session,
            request,
            controller,
            current,
            activity,
            retained,
            preview,
            photoInput,
            memory,
          }),
          ...fileTurn?.observer,
        });
        if (
          !ownsOutcome(current(), controllers.get(id) === controller, request)
        )
          return;
        if (!acceptMedia(outcome, id, cancel)) return;
        completion.ended = finish.hasTerminalOutcome(outcome);
        lifetime.outcome(controller, outcome);
        if (outcome.status === 'failure' || outcome.status === 'unavailable') {
          const failure =
            outcome.status === 'failure' ? outcome : 'unavailable';
          // Nobody stopped this request, so its question is not taken back.
          if (
            failure !== 'unavailable' &&
            failure.kind === 'cancelled' &&
            !returnedInput?.prepared()
          )
            return cancel(id, true, 'interrupted');
          fail(failure, undefined, retained?.toolMessageId);
          return;
        }
        if (outcome.status === 'answer')
          lifetime.answered(
            controller,
            ((request.answered = true), request.committed),
          );
        publishConversationAnswer(request, {
          id,
          userMessageId,
          messageId: outcome.status === 'answer' ? responseId : ++messageId,
          copy,
          outcome,
          dailyReport: session.dailyReport,
          activity,
          retainedTurnId:
            request.committed && retained ? retained.toolMessageId : undefined,
          retentionUnavailable: Boolean(retained && !request.committed),
          retainedRequest: retained,
          currentFile: fileTurn,
          request,
          find,
          update,
        });
        if (outcome.status === 'answer' && request.committed && memory) {
          completion.memoryShown = true;
          memory.show();
        }
      } catch {
        const interrupted =
          retention && !retained && session.messages.at(-1)?.id === visitRetryOf
            ? session.messages
            : undefined;
        if (current()) fail('unavailable', undefined, undefined, interrupted);
      } finally {
        if (!completion.memoryShown) memory?.discard();
        await finish.finishConversationLiveRequest(ownership, {
          id,
          ended: completion.ended,
          controller,
          current,
          request,
          cancel,
          previewError: copy.previewSaveFailed,
          retained,
          snapshot,
          presentation: { photoInput, preview, activity },
        });
      }
    },
    resumeCold: createConversationColdRequest({ ...ownership, cancel }),
    retrySave: saveRecovery.retry,
    resumeSaves: saveRecovery.resume,
    forgetSaves: saveRecovery.forget,
  };
}
