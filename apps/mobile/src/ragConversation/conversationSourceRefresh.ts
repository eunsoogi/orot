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

/** Withhold saved answers synchronously and reload only surviving durable turns.
 * A request that is running, or an answer that still waits for its save, was
 * made from records it already read: it stays, whatever was deleted since. */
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
  const working = (session: ConversationSession) =>
    session.busy ||
    Boolean(session.pendingMessage) ||
    Boolean(session.unsavedCount);
  for (const session of snapshot.sessions)
    if (!working(session)) requests.clearSteering(session.id);
  const scoped = snapshot.sessions.filter(
    session => origin === 'healthkit' || working(session),
  );
  if (scoped.length) {
    for (const session of scoped) restoration.invalidatePage(session.id);
    const restrict = (session: ConversationSession) => ({
      historyLoading: false,
      savedHistoryDisplay: undefined,
      joinedHistory: undefined,
      currentDisplayMessages: undefined,
      historyLoadFailed: session.historyLoading || session.historyLoadFailed,
      messages: filterHealthDerivedMessages(
        session.messages,
        deletedIds,
        message =>
          message.id === session.pendingMessage?.id ||
          Boolean(
            message.toolMessageId &&
            requests.awaitsSave(session.id, message.toolMessageId),
          ),
      ).map(message => ({ ...message, steeringInstructions: undefined })),
      // A treatment card may depend on a deleted health source; its result must be reopened and revalidated.
      taskCards: session.taskCards?.filter(
        card => card.task.kind !== 'treatment',
      ),
      ...(working(session)
        ? {}
        : {
            steeringInstructions: [],
            steeringAvailable: false,
            steeringSubmitting: false,
            steeringError: false,
            artifactContinuation: null,
          }),
    });
    const deleted = snapshot.deleted;
    input.apply({
      sessions: snapshot.sessions.map(session =>
        scoped.includes(session)
          ? { ...session, ...restrict(session) }
          : session,
      ),
      deleted: deleted
        ? {
            ...deleted,
            session: { ...deleted.session, ...restrict(deleted.session) },
          }
        : null,
    });
    for (const session of scoped) {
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
  }
  if (origin === 'healthkit') {
    input.refreshTitles?.().catch(() => {});
    return;
  }
  for (const session of snapshot.sessions) {
    if (scoped.includes(session)) continue;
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
