import { createComposerOverviewPossibilityReceipt } from './composerOverviewPossibilityReceipt';
import { createComposerPreparedVisitReceipt } from './composerPreparedVisitReceipt';
import { archivedConversationAnswerTarget } from './archivedConversationAnswerTarget';
import { stageDailyReportMemory } from './conversationDailyReportMemoryJobs';
import { AppState } from 'react-native';
import type { createConversationTurnActivity } from './conversationTurnActivity';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { createConversationRequestSaveRecovery } from './conversationRequestSaveRecovery';
import type { createConversationRequestLifetime } from './conversationRequestLifetime';
import type { createConversationSteeringOwner } from './conversationSteeringOwner';
import type { createConversationOrdinaryMemoryOwner } from './conversationOrdinaryMemoryOwner';
import type { startConversationRetainedRequest } from './conversationPhotoRequestStart';
import {
  conversationPreviewObserver,
  type createConversationRequestPreview,
} from './conversationRequestPreview';
import { retainedHistoryTurns, savedCalls } from './conversationHistoryPayload';
import { requestIdentityObserver } from './conversationRequestIdentity';
import type {
  ConversationSession,
  ConversationSessionOptions,
  PendingTurn,
} from './conversationSessionTypes';
import type { RagConversationObserver } from './service';
type Owner = {
  readonly find: (id: number) => ConversationSession | undefined;
  readonly update: (id: number, change: Partial<ConversationSession>) => void;
  readonly activeSelection?: (id: number) => number | undefined;
  readonly conversationScope: (id: number) => string;
  readonly retention?: ConversationSessionOptions['retention'];
  readonly lifetime: ReturnType<typeof createConversationRequestLifetime>;
  readonly saveRecovery: ReturnType<
    typeof createConversationRequestSaveRecovery
  >;
  readonly steering: ReturnType<typeof createConversationSteeringOwner>;
  readonly ordinaryMemory: ReturnType<
    typeof createConversationOrdinaryMemoryOwner
  >;
};

/** Keep the fresh send observer separate from cold adoption and save retry. */
export function liveConversationObservers(
  owner: Owner,
  input: {
    id: number;
    session: ConversationSession;
    request: PendingTurn;
    controller: AbortController;
    current: () => boolean;
    activity: ReturnType<typeof createConversationTurnActivity>;
    retained?: ReturnType<typeof createConversationTurnRetention>;
    preview?: ReturnType<typeof createConversationRequestPreview>;
    photoInput: Awaited<ReturnType<typeof startConversationRetainedRequest>>;
    memory: ReturnType<Owner['ordinaryMemory']['begin']>;
  },
): RagConversationObserver {
  const {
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
  } = input;
  const recovery =
    retained && owner.saveRecovery.observer(id, retained, request, current);
  const reportSelection = owner.activeSelection?.(id);
  const ownsReportSelection = () =>
    reportSelection !== undefined &&
    owner.activeSelection?.(id) === reportSelection;
  activity.setLayoutCurrent(ownsReportSelection);
  const execution = owner.lifetime.executionObserver(controller);
  const saveLocalClarification = retained?.completeLocalClarification;
  const retainedHistory = retainedHistoryTurns(
    session.messages,
    request.question,
  );
  const overviewReceiptOwner = {
    original: session.messages,
    messages: () => owner.find(id)?.messages,
    lease: () => owner.retention?.activeLease(id) ?? undefined,
    current() {
      const visible = owner.find(id);
      return (
        current() &&
        !controller.signal.aborted &&
        ownsReportSelection() &&
        AppState.currentState === 'active' &&
        Boolean(
          visible &&
          !visible.quarantined &&
          !visible.restoring &&
          !visible.restoreFailed &&
          !visible.leaseRefreshRequired &&
          !visible.modelSelectionPending &&
          !visible.modelSelectionFailed,
        )
      );
    },
  };
  const possibilityReceipt =
    !photoInput &&
    createComposerOverviewPossibilityReceipt(overviewReceiptOwner);
  const preparedVisitReceipt =
    !photoInput &&
    createComposerPreparedVisitReceipt({
      ...overviewReceiptOwner,
      mountedSession: id,
    });
  return {
    ...(possibilityReceipt ? { possibilityReceipt } : {}),
    ...(preparedVisitReceipt ? { preparedVisitReceipt } : {}),
    ...(retained && recovery
      ? (memory?.wrap(retained, recovery) ?? recovery)
      : {}),
    ...(saveLocalClarification && !photoInput
      ? {
          async onLocalVisitClarification(signal: AbortSignal) {
            request.saving = true;
            try {
              await saveLocalClarification(request.question, signal, current);
              request.committed = true;
            } finally {
              request.saving = false;
            }
          },
        }
      : {}),
    ...(retained && !photoInput
      ? {
          admitDailyReportMemory(tap) {
            if (!current() || !ownsReportSelection()) return undefined;
            const lease = owner.retention?.activeLease(id);
            const scope = owner.conversationScope(id);
            const bookmark = retained.admitDailyReportMemory(tap);
            if (!lease || !bookmark) return undefined;
            return report => {
              if (!current() || !ownsReportSelection()) return;
              stageDailyReportMemory(request, jobCurrent =>
                bookmark(report, () => {
                  const latest = owner.retention?.activeLease(id);
                  const visible = owner.find(id);
                  return (
                    jobCurrent() &&
                    ownsReportSelection() &&
                    !controller.signal.aborted &&
                    AppState.currentState === 'active' &&
                    !!visible &&
                    !visible.quarantined &&
                    !visible.leaseRefreshRequired &&
                    !visible.modelSelectionPending &&
                    !visible.modelSelectionFailed &&
                    owner.conversationScope(id) === scope &&
                    latest?.id === lease.id &&
                    latest.version === lease.version
                  );
                }),
              );
            };
          },
        }
      : {}),
    ...execution,
    onApprovedSave() {
      const host = execution.onApprovedSave?.();
      request.saving = true;
      return {
        release: () => host?.release(),
        renew: () =>
          host ? host.renew() : Promise.resolve(!controller.signal.aborted),
        markCommitted() {
          // The entry is stored, the reply is not yet. Only a stop from here on
          // must still let the request say what was saved.
          const keep = () => {
            request.committed = true;
          };
          if (controller.signal.aborted) keep();
          else
            controller.signal.addEventListener('abort', keep, { once: true });
        },
        finish() {
          request.saving = false;
        },
      };
    },
    onSteeringReady: store => owner.steering.bind(id, store, current),
    conversationScope: owner.conversationScope(id),
    ...(photoInput ? { photoInput } : {}),
    archivedAnswerMemoryTarget: archivedConversationAnswerTarget({
      session,
      find: () => owner.find(id),
      lease: () => owner.retention?.activeLease(id),
      current: () => current() && ownsReportSelection(),
      sameOwner: ownsReportSelection,
      currentUserId: request.userMessageId,
      priorRetainedAnswerId: retainedHistory.at(-1)?.id,
    }),
    retainedHistory,
    retainedVoiceCallIds: savedCalls(session.taskCards),
    ...requestIdentityObserver(owner.retention, retained, id),
    artifactContinuation: session.artifactContinuation ?? null,
    onArtifactContinuation(value) {
      if (current()) owner.update(id, { artifactContinuation: value });
    },
    ...activity.observer,
    ...(preview ? conversationPreviewObserver(preview, activity) : {}),
  };
}
