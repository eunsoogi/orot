import { createEmptyConversation } from './conversationEmptySession';
import type {
  ConversationSessionOptions,
  ConversationSnapshot,
  ConversationSession,
} from './conversationSessionTypes';
import type { createConversationSessionRequests } from './conversationSessionRequests';
import type { createConversationSessionRestoreState } from './conversationSessionRestoreState';
import type { SourceDeletionEvent } from '../storage/localDataClearEvents';
import { filterHealthDerivedMessages } from './conversationHealthDeletion';

/** Withhold cached answers synchronously and reload only surviving durable turns. */
export function refreshConversationSources(input: {
  snapshot: ConversationSnapshot;
  event?: SourceDeletionEvent;
  deferReloadId?: number;
  options: ConversationSessionOptions;
  requests: ReturnType<typeof createConversationSessionRequests>;
  restoration: ReturnType<typeof createConversationSessionRestoreState>;
  refreshTasks: (id: number, durableId: string) => Promise<void>;
  retryTaskIds: ReadonlySet<number>;
  update: (id: number, change: Partial<ConversationSession>) => void;
  apply: (change: Partial<ConversationSnapshot>) => void;
  /** Re-read saved titles once the cached view is withheld. */
  refreshTitles?: () => Promise<void>;
}) {
  const { snapshot, options, requests, restoration, update } = input;
  const [origin, deletedIds] = input.event ?? [];
  // An answer read from a deleted source must not stay in a kept model context.
  options.releaseLiveContext?.();
  for (const session of snapshot.sessions) requests.clearSteering(session.id);
  if (origin === 'healthkit') {
    for (const session of snapshot.sessions) {
      restoration.invalidatePage(session.id);
      requests.discardOpenings(session.id);
    }
    const restrict = (session: ConversationSession) => ({
      historyLoading: false,
      savedHistoryDisplay: undefined,
      joinedHistory: undefined,
      currentDisplayMessages: undefined,
      historyLoadFailed: session.historyLoading || session.historyLoadFailed,
      messages: filterHealthDerivedMessages(session.messages, deletedIds).map(
        message => ({ ...message, steeringInstructions: undefined }),
      ),
      // A treatment card may depend on a deleted health source; its result must be reopened and revalidated.
      taskCards: session.taskCards?.filter(
        card => card.task.kind !== 'treatment',
      ),
      steeringInstructions: [],
      steeringAvailable: false,
      steeringSubmitting: false,
      steeringError: false,
      artifactContinuation: null,
      ...(session.pendingMessage
        ? {
            pendingMessage: {
              ...session.pendingMessage,
              content: '',
              initialResponse: undefined,
              previousOutputs: undefined,
              withholdHealthBody: true,
              deletedHealthIds:
                deletedIds &&
                (!session.pendingMessage.withholdHealthBody ||
                  session.pendingMessage.deletedHealthIds)
                  ? new Set([
                      ...(session.pendingMessage.deletedHealthIds ?? []),
                      ...deletedIds,
                    ])
                  : undefined,
              toolEvents: session.pendingMessage.toolEvents?.filter(
                event => event.inputSummary.sourceKind === 'external_medical',
              ),
            },
          }
        : {}),
    });
    const deleted = snapshot.deleted;
    input.apply({
      sessions: snapshot.sessions.map(session => ({
        ...session,
        ...restrict(session),
      })),
      deleted: deleted
        ? {
            ...deleted,
            session: { ...deleted.session, ...restrict(deleted.session) },
          }
        : null,
    });
    for (const session of snapshot.sessions) {
      if (session.id === input.deferReloadId) continue;
      // Re-run only an already pending restore to fence its earlier storage read.
      const durableId = options.retention?.activeIdentity(session.id);
      if (
        durableId &&
        (session.restoring ||
          (options.readSavedHistoryDisplay && session.id === snapshot.activeId))
      )
        restoration.start(session.id, durableId).catch(() => {});
      else if (
        durableId &&
        (!session.restoreFailed || input.retryTaskIds.has(session.id))
      )
        input.refreshTasks(session.id, durableId).catch(() => {});
    }
    input.refreshTitles?.().catch(() => {});
    return;
  }
  for (const session of snapshot.sessions) {
    requests.abandon(session.id);
    requests.forgetSaves(session.id);
    const reload = session.id !== input.deferReloadId;
    if (reload) restoration.forget(session.id);
    else restoration.invalidatePage(session.id);
    const durableId = options.retention?.activeIdentity(session.id);
    update(session.id, {
      messages: [],
      savedHistoryDisplay: undefined,
      joinedHistory: undefined,
      currentDisplayMessages: undefined,
      taskCards: [],
      title: createEmptyConversation(session.id).title,
      pendingMessage: null,
      unsavedCount: 0,
      error: '',
      restoreFailed: false,
      artifactContinuation: null,
    });
    if (reload && durableId && options.restoreSession)
      restoration.start(session.id, durableId).catch(() => {});
  }
  // Withdraw the stale Undo view, not the independent conversation record.
  if (snapshot.deleted) input.apply({ deleted: null });
  input.refreshTitles?.().catch(() => {});
}
