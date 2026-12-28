import type { SqlDatabase } from '@orot/storage';
import {
  proveRemovedMaterialQuestion,
  saveRemovedMaterialQuestion,
} from './removedMaterialQuestion';
import {
  proveRemovedAttachmentArtifact,
  queueExclusiveAttachmentPhotoCleanup,
  readRemovableAttachmentInput,
} from './removedAttachmentArtifact';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';
import {
  exactAnswerArtifactWhere,
  resolveSingleAnswerBranch,
  type SingleAnswerDeletionBranch,
  type SingleAnswerDeletionTarget,
} from './singleAnswerDeletionBranch';

export type {
  SingleAnswerDeletionBranch,
  SingleAnswerDeletionTarget,
} from './singleAnswerDeletionBranch';

export type SingleAnswerDeletionOutcome =
  'deleted' | 'active_work' | 'changed' | 'failed';

export type PreparedSingleAnswerDeletion =
  | Readonly<{
      status: 'ready';
      branch: SingleAnswerDeletionBranch;
      sessionId: string;
      sessionVersion: number;
      generation: number;
      commit: () => Promise<SingleAnswerDeletionOutcome>;
    }>
  | Readonly<{ status: 'active_work' | 'unavailable' }>;

export type SingleAnswerDeletionHooks = Readonly<{
  hasActiveWork?: (sessionId: string, answerId: string) => boolean;
  reconcileStoredPhotos?: () => Promise<unknown>;
  retryConfirmedPhotoCleanup?: () => Promise<unknown>;
}>;

/**
 * Prepare a verified single-answer deletion. The returned commit closure
 * rechecks identity, version, generation, and branch inside a transaction so
 * stale confirmations or branch switches abort without mutating storage.
 */
export async function prepareSingleAnswerDeletion(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  target: SingleAnswerDeletionTarget,
  hooks: SingleAnswerDeletionHooks = {},
): Promise<PreparedSingleAnswerDeletion> {
  await ensure();
  const initial = await resolveSingleAnswerBranch(
    database,
    target,
    hooks.hasActiveWork,
  );
  if (initial.status !== 'ready') return initial;

  let consumed = false;
  return {
    status: 'ready',
    branch: initial.branch,
    sessionId: target.sessionId,
    sessionVersion: initial.sessionVersion,
    generation: initial.generation,
    async commit(): Promise<SingleAnswerDeletionOutcome> {
      if (consumed) return 'changed';
      consumed = true;
      const state: { outcome: SingleAnswerDeletionOutcome } = {
        outcome: 'failed',
      };
      const abortTx = new Error('Single answer deletion aborted.');
      try {
        const lockedTarget: SingleAnswerDeletionTarget = {
          ...target,
          createdAt: initial.createdAt,
        };
        await database.transaction(async tx => {
          const current = await resolveSingleAnswerBranch(
            tx,
            lockedTarget,
            hooks.hasActiveWork,
          );
          if (current.status === 'active_work') {
            state.outcome = 'active_work';
            throw abortTx;
          }
          if (
            current.status !== 'ready' ||
            current.branch !== initial.branch ||
            current.createdAt !== initial.createdAt ||
            current.sessionVersion !== initial.sessionVersion ||
            current.generation !== initial.generation
          ) {
            state.outcome = 'changed';
            throw abortTx;
          }
          const args = [
            target.id,
            target.sessionId,
            initial.createdAt,
            initial.sessionVersion,
            initial.generation,
          ];
          const selection = `SELECT a.id ${exactAnswerArtifactWhere} AND s.version = ? AND s.generation = ?`;

          if (initial.branch === 'direct_photo_turn') {
            await tx.execute(
              'INSERT OR IGNORE INTO conversation_deleted_artifacts (id) VALUES (?)',
              [target.id],
            );
            const gone = await tx.execute(
              'SELECT 1 WHERE EXISTS (SELECT 1 FROM conversation_deleted_artifacts WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM conversation_direct_photo_replies WHERE id = ?)',
              [target.id, target.id],
            );
            if (gone.rows.length !== 1) throw abortTx;
          } else if (initial.branch === 'plain_preserve_question') {
            const retained = await saveRemovedMaterialQuestion(
              tx,
              selection,
              args,
            );
            if (!retained) throw abortTx;
            const deleted = await tx.execute(
              `DELETE FROM conversation_artifacts WHERE id IN (${selection})`,
              args,
            );
            const proved = await proveRemovedMaterialQuestion(
              tx,
              target.id,
              target.sessionId,
              initial.generation,
              initial.sessionVersion,
              initial.createdAt,
            );
            if (deleted.rowsAffected !== 1 || !proved) throw abortTx;
          } else if (initial.branch === 'attachment_turn') {
            const validated = await readRemovableAttachmentInput(
              tx,
              selection,
              args,
            );
            if (!validated) throw abortTx;
            await queueExclusiveAttachmentPhotoCleanup(tx, target.id);
            const deleted = await tx.execute(
              `DELETE FROM conversation_artifacts WHERE id IN (${selection})`,
              args,
            );
            const proved = await proveRemovedAttachmentArtifact(tx, target.id);
            if (deleted.rowsAffected !== 1 || !proved) throw abortTx;
          } else {
            const deleted = await tx.execute(
              `DELETE FROM conversation_artifacts WHERE id IN (${selection})`,
              args,
            );
            const proved = await tx.execute(
              'SELECT 1 WHERE EXISTS (SELECT 1 FROM conversation_deleted_artifacts WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM conversation_artifacts WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM conversation_removed_material_questions WHERE id = ?)',
              [target.id, target.id, target.id],
            );
            if (deleted.rowsAffected !== 1 || proved.rows.length !== 1)
              throw abortTx;
          }
          await closeMemoriesOfConversation(tx);
          state.outcome = 'deleted';
        });
      } catch (error) {
        if (error !== abortTx) return 'failed';
      }
      if (state.outcome === 'deleted') {
        notifyConversationVisibilityChanged(target.sessionId);
        notifyLocalSourceDeleted('local', new Set([target.id]), {
          artifactIds: new Set([target.id]),
        });
        if (initial.branch === 'direct_photo_turn')
          await hooks.reconcileStoredPhotos?.().catch(() => {});
        if (initial.branch === 'attachment_turn')
          await hooks.retryConfirmedPhotoCleanup?.().catch(() => {});
      }
      return state.outcome;
    },
  };
}
