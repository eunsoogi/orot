import { beginWarmDispatchTurn as beginTurn } from './conversationWarmDispatchReservation';
import { hasShownUnsavedAnswer } from './conversationShownAnswerExpiry';
import { finishConversationLiveRequest } from './finishConversationLiveRequest';
import { liveConversationObservers } from './conversationLiveObservers';
import { createConversationFileTurnRetention as createFileTurn } from './conversationFileTurnRetention';
import { createConversationOrdinaryMemoryOwner } from './conversationOrdinaryMemoryOwner';
import { createConversationSteeringOwner } from './conversationSteeringOwner';
import { createConversationColdRequest } from './conversationColdRequest';
import { getRagConversationFailureCopy } from './copy';
import * as turnActivity from './conversationTurnActivity';
import {
  type ConversationActivityTracker,
  activityNotifier,
  createConversationActivity as createActivity,
} from './conversationActivity';
import { createConversationRequestDisposal } from './conversationRequestDisposal';
import { conversationHistoryPayload } from './conversationHistoryPayload';
import { publishConversationAnswer } from './conversationDailyReportMemoryJobs';
import { prepareConversationRequest } from './conversationRequestStart';
import { bindRequestCancel } from './conversationRequestIdentity';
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
import type {
  ConversationSender,
  ConversationSession,
  ConversationSessionOptions,
  PendingTurn,
} from './conversationSessionTypes';
export function createConversationSessionRequests(
  find: (id: number) => ConversationSession,
  update: (id: number, change: Partial<ConversationSession>) => void,
  conversationScope: (id: number) => string,
  retention?: ConversationSessionOptions['retention'],
  execution?: ConversationSessionOptions['execution'],
  photo?: Parameters<typeof startRetainedRequest>[0]['photo'],
  cold?: ConversationSessionOptions['coldResume'],
  memoryPort?: ConversationSessionOptions['ordinaryMemory'],
  activeSelection?: (id: number) => number | undefined,
) {
  const steering = createConversationSteeringOwner(find, update);
  const app = { execution, activeSelection, find, update };
  const ordinaryMemory = createConversationOrdinaryMemoryOwner(memoryPort, app);
  let messageId = 0;
  const saveRecovery = createConversationRequestSaveRecovery(update, find);
  const controllers = new Map<number, AbortController>();
  const pendingTurns = new Map<number, PendingTurn>();
  const snapshots = new Map<number, ConversationActivityTracker>();
  const activities = new Map<number, turnActivity.ConversationTurnActivity>();
  const lifetime = createConversationRequestLifetime({
    execution,
    pauseState: (id, continueWorkflow) => update(id, { continueWorkflow }),
    interrupt: id => cancel(id, false, 'interrupted'),
    acceptNativeExpiry: id =>
      !hasShownUnsavedAnswer(pendingTurns.get(id), find(id)),
    reportFenceFailure: id =>
      update(id, { error: getRagConversationFailureCopy('unavailable') }),
  });
  const retainPartial = retainPartialFor(find, update, () => ++messageId);
  const ownership = {
    ...app,
    conversationScope,
    cold,
    confirmPhotoResume: photo?.consent.confirm,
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
      onSend: ConversationSender,
      explicitQuestion?: Parameters<typeof prepareConversationRequest>[2],
      hasPhoto = false,
      onOwner?: (cancel: () => boolean) => void,
      visitRetryOf?: number,
      currentFileDraft?: PendingTurn['localFileDraft'],
    ) {
      const session = find(id);
      const start = prepareConversationRequest(
        session,
        () => ++messageId,
        explicitQuestion,
        hasPhoto,
        currentFileDraft,
      );
      if (!start) return;
      const { request, responseId, change, copy, memoryMode } = start;
      const currentFile = Boolean(request.localFileDraft);
      const { question, userMessageId } = request;
      const fail = failureReporter(find, update, request, retainPartial, id);
      const history = conversationHistoryPayload(session.messages, question);
      const controller = new AbortController();
      const { signal } = controller;
      const snapshot = createActivity(id, responseId, userMessageId);
      snapshots.set(id, snapshot);
      controllers.set(id, controller);
      pendingTurns.set(id, request);
      const memory = currentFile
        ? undefined
        : ordinaryMemory.begin(id, question, signal, memoryMode);
      onOwner?.(bindRequestCancel(controllers, id, controller, cancel));
      update(id, { ...change, requestActivity: snapshot.getSnapshot() });
      const current = () =>
        controllers.get(id) === controller && !signal.aborted;
      let memoryShown = false;
      let activity: turnActivity.ConversationTurnActivity | undefined;
      let retained: Awaited<ReturnType<typeof beginTurn>>;
      let preview: ReturnType<typeof requestPreview> | undefined;
      let photoInput: Awaited<ReturnType<typeof startRetainedRequest>>;
      try {
        retained =
          retention && !currentFile
            ? await beginTurn(retention, id, controller.signal, onSend)
            : undefined;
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
        preview = preparePreview(id, retained, current, copy.previewSaveFailed);
        activity = turnActivity.createConversationTurnActivity({
          id,
          userMessageId,
          responseId,
          find,
          update,
          current,
          retained,
          activity: snapshot,
          activityChanged: activityNotifier(current, update, id, snapshot),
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
        lifetime.outcome(controller, outcome);
        if (outcome.status === 'failure' || outcome.status === 'unavailable') {
          const failure =
            outcome.status === 'failure' ? outcome : 'unavailable';
          fail(failure, undefined, retained?.toolMessageId);
          return;
        }
        if (outcome.status === 'answer')
          lifetime.answered(controller, request.committed);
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
          restorePromptToComposer: request.restorePromptToComposer,
          find,
          update,
        });
        if (outcome.status === 'answer' && request.committed && memory) {
          memoryShown = true;
          memory.show();
        }
      } catch {
        const interrupted =
          retention && !retained && session.messages.at(-1)?.id === visitRetryOf
            ? session.messages
            : undefined;
        if (current()) fail('unavailable', undefined, undefined, interrupted);
      } finally {
        if (!memoryShown) memory?.discard();
        await finishConversationLiveRequest(ownership, {
          id,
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
