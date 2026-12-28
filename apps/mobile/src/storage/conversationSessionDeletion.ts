import type { SqlDatabase } from '@orot/storage';
import { isConversationPhotoSourceId } from '../ragConversation/conversationSubmittedInput';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';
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

          // Fence exclusive conversation-staged attachment files before removing the session.
          if (
            (await hasStorageTable(tx, 'conversation_request_sources')) &&
            (await hasStorageTable(
              tx,
              'conversation_request_removed_sources',
            )) &&
            (await hasStorageTable(tx, 'conversation_session_photo_cleanup'))
          ) {
            const hasCatalog = await hasStorageTable(tx, 'source_records');
            const exclusive = await tx.execute(
              `SELECT DISTINCT x.source_id
               FROM conversation_request_sources x
               JOIN conversation_requests r ON r.id = x.request_id
               WHERE r.session_id = ?
                 ${hasCatalog ? 'AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = x.source_id)' : ''}
                 AND NOT EXISTS (
                   SELECT 1 FROM conversation_request_sources linked
                   JOIN conversation_requests other ON other.id = linked.request_id
                   WHERE linked.source_id = x.source_id AND other.session_id <> r.session_id
                 )`,
              [sessionId],
            );
            for (const row of exclusive.rows) {
              if (!isConversationPhotoSourceId(row.source_id))
                throw new Error('Invalid conversation attachment source.');
              await tx.execute(
                'INSERT OR IGNORE INTO conversation_request_removed_sources (id) VALUES (?)',
                [row.source_id],
              );
              await tx.execute(
                'INSERT OR IGNORE INTO conversation_session_photo_cleanup (source_id, pending) VALUES (?, 1)',
                [row.source_id],
              );
              state.queuedPhotos = true;
            }
          }

          await tx.execute(
            'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
            [sessionId],
          );
          const removed = await tx.execute(
            'DELETE FROM conversation_artifact_sessions WHERE id = ? AND version = ? AND hidden = 0',
            [sessionId, preview.version],
          );
          if (removed.rowsAffected !== 1) throw abortTx;
          await closeMemoriesOfConversation(tx);
          state.outcome = 'deleted';
        });
      } catch (error) {
        if (error !== abortTx) return 'failed';
      }
      if (state.outcome === 'deleted') {
        const removedIds = new Set(preview.items.map(item => item.id));
        notifyConversationVisibilityChanged(sessionId);
        notifyLocalSourceDeleted('local', removedIds, {
          artifactIds: removedIds,
        });
        drainVisitQuestionRemovals();
        await hooks.reconcileStoredPhotos?.().catch(() => {});
        if (state.queuedPhotos)
          await hooks.retryConfirmedPhotoCleanup?.().catch(() => {});
      }
      return state.outcome;
    },
  };
}
