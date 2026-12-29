import { stopSettlement } from './conversationStopSettlement';
import { observeConversationFinalization as finalize } from './conversationFinalizationDiagnostics';
import { hasUncommittedTurn } from './hasUncommittedTurn';
import type { PendingTurn } from './conversationSessionTypes';
import type { ConversationColdRequestInput } from './conversationColdRequestInput';
import type { Turn } from './conversationLifetimeEntry';
import {
  createConversationActivity,
  activityNotifier,
} from './conversationActivity';
import * as turnActivity from './conversationTurnActivity';
import * as continued from './coldTurnObserver';
import {
  replaceColdConversationAnswer,
  withoutColdRecovery,
  coldOutcomeFailure,
  coldPausedMessages,
} from './replaceColdConversationAnswer';
import { ownsOutcome } from './conversationOutcomeOwnership';
import { generationError } from './conversationError';
/** An explicit button adopts the existing request. No send, new identity, or automatic retry is allowed. */
export function createConversationColdRequest(
  input: ConversationColdRequestInput,
) {
  return async (id: number, requestId: string) => {
    const { cold, retention } = input;
    const session = input.find(id);
    const bubble = continued.continuableBubble(session, requestId);
    if (
      !cold ||
      !retention?.adoptTurn ||
      !retention.releaseAdoptedTurn ||
      !session ||
      !bubble ||
      input.controllers.has(id)
    )
      return;
    const user = session.messages[session.messages.indexOf(bubble) - 1];
    const lease = retention.activeLease(id);
    if (!lease || user?.role !== 'user') return;
    const identity = {
      requestId,
      sessionId: lease.id,
      sessionVersion: lease.version,
    };
    const controller = new AbortController();
    let stopFence: Promise<void> | undefined;
    const request: PendingTurn = {
      question: user.content,
      userMessageId: user.id,
      requestIntent: continued.continuedIntent(user.content),
      restorePromptToComposer: false,
      saving: false,
      committed: false,
      coldResponseId: bubble.id,
      stopCold() {
        if (stopFence) return;
        request.coldStopping = true;
        stopFence = cold
          .stop(identity)
          .catch(() => {
            if (input.controllers.get(id) === controller)
              input.update(id, generationError('unavailable', request));
          })
          .finally(() => {
            request.coldStopping = false;
          });
      },
    };
    input.controllers.set(id, controller);
    input.pendingTurns.set(id, request);
    // Protected history must remain resolved across inspect/adopt waits, not just at the tap.
    const current = () =>
      input.controllers.get(id) === controller &&
      !controller.signal.aborted &&
      continued.isReadable(input.find(id));
    let turn: Turn | undefined;
    let activity: turnActivity.ConversationTurnActivity | undefined;
    let memory: ReturnType<typeof continued.coldTurnObserver>['memory'];
    let paused = false;
    const snapshot = createConversationActivity(id, bubble.id, user.id);
    // A protected-storage wait must acknowledge Stop before its durable fence settles.
    input.snapshots.set(id, snapshot);
    const requestActivity = snapshot.getSnapshot();
    input.update(id, { busy: true, error: '', requestActivity });
    try {
      const recovery = await cold.inspect(identity, controller.signal);
      if (!recovery || !current()) throw new Error('Cold owner changed.');
      turn = await retention.adoptTurn(
        id,
        requestId,
        controller.signal,
        continued.coldToolAdapters(cold, requestId),
      );
      if (!current()) return;
      await input.lifetime.resume(id, controller, turn, recovery.attempt + 1);
      if (!current()) return;
      const sourceOwner = {
        ...identity,
        operationRunId: recovery.operationRunId,
      };
      snapshot.waiting();
      input.update(id, {
        requestActivity: snapshot.getSnapshot(),
        // Replace globally reissued tool aliases before this owner can expose source actions.
        messages: input
          .find(id)
          .messages.map(message =>
            message.id === bubble.id
              ? { ...message, sourceOwner, toolEvents: recovery.events }
              : message,
          ),
        pendingMessage: {
          id: bubble.id,
          content: bubble.content,
          activity: '',
          toolMessageId: requestId,
          toolEvents: recovery.events,
          sourceOwner,
        },
      });
      activity = turnActivity.createConversationTurnActivity({
        request,
        id,
        responseId: bubble.id,
        find: input.find,
        update: input.update,
        current,
        retained: turn,
        activity: snapshot,
        initialToolEvents: recovery.events,
        activityChanged: activityNotifier(current, input.update, id, snapshot),
      });
      input.activities.set(id, activity);
      const own = continued.coldTurnObserver(
        { ...input, cold },
        {
          id,
          identity,
          controller,
          turn,
          request,
          current,
          activity,
          recovery,
        },
      );
      memory = own.memory;
      const result = await cold.resume(
        identity,
        controller.signal,
        own.observer,
      );
      if (
        !ownsOutcome(
          current(),
          input.controllers.get(id) === controller,
          request,
        )
      )
        return;
      const latest = input.find(id);
      if (result.status === 'paused') {
        paused = true;
        input.update(id, {
          pendingMessage: null,
          messages: coldPausedMessages(latest, bubble.id, result, sourceOwner),
        });
      } else if (result.outcome.status === 'answer') {
        const change = replaceColdConversationAnswer({
          session: latest,
          requestId,
          responseId: bubble.id,
          userMessageId: user.id,
          owner: result.sourceOwner,
          outcome: result.outcome,
          committed: request.committed,
          request,
          requestCreatedAt: turn.requestCreatedAt,
        });
        if (change) input.update(id, change);
        input.lifetime.answered(controller, request.committed);
        if (request.committed) {
          memory?.show();
          memory = undefined;
        }
      } else {
        input.lifetime.outcome(controller, result.outcome);
        input.update(id, {
          ...coldOutcomeFailure(result.outcome, request),
          messages: withoutColdRecovery(latest, bubble.id, result.outcome),
        });
      }
    } catch {
      if (current()) {
        const eligible = await cold
          .inspect(identity, controller.signal)
          .catch(() => undefined);
        const changed = await cold.sourcesChanged(identity).catch(() => false);
        if (current())
          input.update(id, {
            ...generationError(
              changed ? 'stale_evidence' : 'unavailable',
              request,
            ),
            ...(!eligible
              ? {
                  messages: withoutColdRecovery(input.find(id), bubble.id),
                }
              : {}),
          });
      }
    } finally {
      memory?.discard();
      input.steering?.finish(id, current, paused || !request.committed);
      activity?.finish(
        paused ? 'interrupted' : input.lifetime.failureStatus(controller),
      );
      await finalize('conversation_activity_flush', () => activity?.flush());
      if (hasUncommittedTurn(turn, request, controller.signal))
        input.lifetime.interrupt(id, 'interrupted');
      await finalize('conversation_stop_fence', () => stopFence);
      await finalize('conversation_lifetime_settle', () =>
        input.lifetime.settle(id, controller),
      );
      if (
        controller.signal.aborted &&
        !request.committed &&
        input.controllers.get(id) === controller
      )
        input.cancel(id, true);
      controller.abort();
      if (turn) retention.releaseAdoptedTurn(id, turn);
      if (input.activities.get(id) === activity) input.activities.delete(id);
      if (input.snapshots.get(id) === snapshot) input.snapshots.delete(id);
      if (input.controllers.get(id) === controller) {
        input.controllers.delete(id);
        input.pendingTurns.delete(id);
        snapshot.settle();
        input.update(id, {
          busy: false,
          pendingMessage: null,
          requestActivity: null,
          continueWorkflow: undefined,
        });
        stopSettlement.finish(controller);
      }
    }
  };
}
