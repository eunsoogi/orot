import type { RagConversationOutcome } from './outcome';
import { stopSettlement } from './conversationStopSettlement';
import { conversationFinalization as finalize } from './conversationFinalizationDiagnostics';
import { hasUncommittedTurn } from './hasUncommittedTurn';
import type { createConversationRequestLifetime } from './conversationRequestLifetime';
import type { createConversationTurnActivity } from './conversationTurnActivity';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { createConversationSteeringOwner } from './conversationSteeringOwner';
import type { createConversationStopHandler } from './conversationStoppedTurn';
import type {
  createConversationActivity,
  ConversationActivityTracker,
} from './conversationActivity';
import type {
  ConversationSession,
  PendingTurn,
} from './conversationSessionTypes';

type Owner = {
  readonly find: (id: number) => ConversationSession;
  readonly update: (id: number, change: Partial<ConversationSession>) => void;
  readonly activeSelection?: (id: number) => number | undefined;
  readonly retryFailedHistory?: (id: number) => Promise<void>;
  readonly controllers: Map<number, AbortController>;
  readonly pendingTurns: Map<number, PendingTurn>;
  readonly activities: Map<
    number,
    ReturnType<typeof createConversationTurnActivity>
  >;
  readonly snapshots: Map<number, ConversationActivityTracker>;
  readonly lifetime: ReturnType<typeof createConversationRequestLifetime>;
  readonly steering: ReturnType<typeof createConversationSteeringOwner>;
};

/** A cancellation or durable pause is not an answer ending. Both live
 * and adopted cold turns use the same accepted terminal-outcome rule. */
export const hasTerminalOutcome = (outcome: RagConversationOutcome) =>
  outcome.status !== 'failure' || outcome.kind !== 'cancelled';

/** The actual owned request settlement is the only automatic retry trigger.
 * A source abandonment or lifecycle disposal does not use this path. */
export function finishConversationReply(
  owner: Pick<
    Owner,
    'find' | 'update' | 'activeSelection' | 'retryFailedHistory'
  >,
  id: number,
  controller: AbortController,
  change: Partial<ConversationSession>,
  ended: boolean,
) {
  const before = owner.find(id);
  const selection = owner.activeSelection?.(id);
  const retry = Boolean(
    ended && before?.busy && before.restoreFailed && selection !== undefined,
  );
  owner.update(id, change);
  stopSettlement.finish(controller);
  const current = owner.find(id);
  if (
    retry &&
    owner.activeSelection?.(id) === selection &&
    current?.restoreFailed &&
    !current.busy &&
    !current.restoring &&
    !current.preparingSend &&
    !current.quarantined &&
    !current.leaseRefreshRequired &&
    current.modelSelectionAdmissionRevision ===
      before.modelSelectionAdmissionRevision
  )
    owner.retryFailedHistory?.(id).catch(() => {});
}

/** Finalize the original reply independently of any optional post-reply note. */
export async function finishConversationLiveRequest(
  owner: Owner,
  value: {
    id: number;
    ended: boolean;
    controller: AbortController;
    current: () => boolean;
    request: PendingTurn;
    cancel: ReturnType<typeof createConversationStopHandler>;
    previewError: string;
    retained: ReturnType<typeof createConversationTurnRetention> | undefined;
    snapshot: ReturnType<typeof createConversationActivity>;
    presentation: Parameters<typeof finalize.presentation>[0];
  },
) {
  const {
    id,
    controller,
    current,
    request,
    cancel,
    previewError,
    retained,
    snapshot,
    presentation,
  } = value;
  const {
    steering,
    lifetime,
    find,
    update,
    activities,
    controllers,
    pendingTurns,
    snapshots,
  } = owner;
  steering.finish(id, current, !request.committed);
  await finalize.presentation(presentation, () =>
    lifetime.failureStatus(controller),
  );
  if (request.committed && find(id)?.error === previewError)
    update(id, { error: '' });
  if (hasUncommittedTurn(retained, request, controller.signal))
    lifetime.interrupt(id, 'interrupted');
  const stopStatus = lifetime.status(id, controller);
  await finalize.lifetime(lifetime, id, controller);
  if (activities.get(id) === presentation.activity) activities.delete(id);
  if (controllers.get(id) !== controller) return;
  if (
    controller.signal.aborted &&
    !request.committed &&
    stopStatus === 'interrupted' &&
    request.failedAnswerMemorySave &&
    retained
  )
    await retained.recordFailedMemorySave(request.question)?.catch(() => {});
  if (controller.signal.aborted && !request.committed) {
    cancel(id, true, stopStatus);
    return;
  }
  controllers.delete(id);
  pendingTurns.delete(id);
  snapshot.settle();
  if (snapshots.get(id) === snapshot) snapshots.delete(id);
  finishConversationReply(
    owner,
    id,
    controller,
    { busy: false, requestActivity: null },
    value.ended && !stopStatus && !controller.signal.aborted,
  );
}

/** Cold adoption relinquishes its own activity and projection even if a newer
 * request replaced the controller while protected cleanup was settling. */
export function finishConversationColdReply(
  owner: Pick<
    Owner,
    | 'find'
    | 'update'
    | 'activeSelection'
    | 'retryFailedHistory'
    | 'controllers'
    | 'pendingTurns'
    | 'snapshots'
    | 'activities'
  >,
  id: number,
  controller: AbortController,
  ended: boolean,
  snapshot: ReturnType<typeof createConversationActivity>,
  activity: ReturnType<typeof createConversationTurnActivity> | undefined,
) {
  if (owner.activities.get(id) === activity) owner.activities.delete(id);
  if (owner.snapshots.get(id) === snapshot) owner.snapshots.delete(id);
  if (owner.controllers.get(id) !== controller) return;
  owner.controllers.delete(id);
  owner.pendingTurns.delete(id);
  snapshot.settle();
  finishConversationReply(
    owner,
    id,
    controller,
    {
      busy: false,
      pendingMessage: null,
      requestActivity: null,
      continueWorkflow: undefined,
    },
    ended,
  );
}
