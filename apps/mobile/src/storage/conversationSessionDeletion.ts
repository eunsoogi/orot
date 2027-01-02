import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import type { SqlDatabase } from '@orot/storage';
import { deleteConversationSessionRows } from './conversationSessionDeletionRows';
import { notifyConversationDeletionCommitted } from './conversationDeletionNotifications';
import { drainVisitQuestionRemovals } from './visitQuestionRemovalLog';
import { hasStorageTable } from './storageTableExists';
import {
  readSessionDeletionPreviewInTx,
  type ConversationSessionDeletionPreview,
} from './conversationSessionDeletionPreview';

export {
  readConversationSessionDeletionPreview,
  type ConversationSessionDeletionPreview,
  type SessionDeletionPreviewItem,
  type SessionDeletionPreviewItemKind,
} from './conversationSessionDeletionPreview';

export type SessionDeletionOutcome =
  'deleted' | 'active_work' | 'changed' | 'failed';

export type PreparedSessionDeletion =
  | Readonly<{
      status: 'ready';
      preview: ConversationSessionDeletionPreview;
      commit: () => Promise<SessionDeletionOutcome>;
    }>
  | Readonly<{ status: 'active_work' | 'unavailable' }>;

export type SessionDeletionHooks = Readonly<{
  hasActiveWork?: (sessionId: string) => boolean;
  reconcileStoredPhotos?: () => Promise<unknown>;
  retryConfirmedPhotoCleanup?: () => Promise<unknown>;
}>;

/**
 * Prepare durable whole-session deletion bound to a verified preview scope.
 * Integrates exclusive staged attachment cleanup (`conversation_session_photo_cleanup`),
 * `reconcileStoredPhotos`, `retryConfirmedPhotoCleanup`, and `closeMemoriesOfConversation`.
 */
export async function prepareConversationSessionDeletion(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  sessionId: string,
  hooks: SessionDeletionHooks = {},
): Promise<PreparedSessionDeletion> {
  if (hooks.hasActiveWork?.(sessionId)) return { status: 'active_work' };
  await ensure();
  if (await hasStorageTable(database, 'conversation_requests')) {
    const active = await database.execute(
      "SELECT 1 FROM conversation_requests WHERE session_id = ? AND status = 'active'",
      [sessionId],
    );
    if (active.rows.length > 0) return { status: 'active_work' };
  }
  const preview = await readSessionDeletionPreviewInTx(database, sessionId);
  if (!preview) return { status: 'unavailable' };

  let consumed = false;
  return {
    status: 'ready',
    preview,
    async commit(): Promise<SessionDeletionOutcome> {
      if (consumed) return 'changed';
      consumed = true;
      const state: { outcome: SessionDeletionOutcome; queuedPhotos: boolean } =
        {
          outcome: 'failed',
          queuedPhotos: false,
        };
      const abortTx = new Error('Session deletion aborted.');
      try {
        await database.transaction(async tx => {
          if (hooks.hasActiveWork?.(sessionId)) {
            state.outcome = 'active_work';
            throw abortTx;
          }
          if (await hasStorageTable(tx, 'conversation_requests')) {
            const active = await tx.execute(
              "SELECT 1 FROM conversation_requests WHERE session_id = ? AND status = 'active'",
              [sessionId],
            );
            if (active.rows.length > 0) {
              state.outcome = 'active_work';
              throw abortTx;
            }
          }
          const current = await readSessionDeletionPreviewInTx(tx, sessionId);
          if (!current || current.scopeRevision !== preview.scopeRevision) {
            state.outcome = 'changed';
            throw abortTx;
          }

          const sources = await deleteConversationSessionRows(tx, {
            id: sessionId,
            version: preview.version,
            generation: preview.generation,
            hidden: 0,
          });
          state.queuedPhotos = sources.length > 0;
          state.outcome = 'deleted';
        });
      } catch (error) {
        if (error !== abortTx) return 'failed';
      }
      if (state.outcome === 'deleted') {
        notifyConversationDeletionCommitted(
          sessionId,
          preview.items.map(item => item.id),
        );
        drainVisitQuestionRemovals();
        await cleanUpConversationMealPhotos(database);
        await hooks.reconcileStoredPhotos?.().catch(() => {});
        if (state.queuedPhotos)
          await hooks.retryConfirmedPhotoCleanup?.().catch(() => {});
      }
      return state.outcome;
    },
  };
}
