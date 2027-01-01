import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import type { SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import { deleteConversationSessionRows } from './conversationSessionDeletionRows';
import { drainVisitQuestionRemovals } from './visitQuestionRemovalLog';
import { fenceConversationRequest } from './conversationRequestFence';
import { rememberConversationHideRollback } from './conversationHideRollback';
import {
  takeConversationRequestHide,
  type ConversationRequestHideOperation,
} from './conversationRequestAdmission';

export function createRemoveOwnedConversationSession(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  ownsDatabase: () => boolean,
) {
  return async function removeOwnedSession(
    id: string,
    expectedVersion = 0,
    expectedGeneration?: number,
    admission?: ConversationRequestHideOperation,
  ) {
    if (
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0 ||
      expectedVersion >= Number.MAX_SAFE_INTEGER
    )
      throw new Error('Conversation session version is invalid.');
    const accepted = admission
      ? takeConversationRequestHide(database, admission)
      : undefined;
    if (admission && !accepted)
      throw new Error('Conversation request owner changed.');
    if (
      accepted &&
      ((expectedGeneration !== undefined &&
        accepted.generation !== expectedGeneration) ||
        accepted.sessionId !== id ||
        accepted.version !== expectedVersion)
    )
      throw new Error('Conversation request owner changed.');
    await ensure();
    const generation = accepted?.generation ?? expectedGeneration;
    const verify = () => {
      if (!ownsDatabase() || accepted?.isCurrent() === false)
        throw new Error('Conversation request owner changed.');
    };
    let sources: string[] = [];
    let changed = false;
    let mayHaveRolledBackOriginal = false;
    await database
      .transaction(async tx => {
        if (
          generation !== undefined &&
          (await readConversationGeneration(tx)) !== generation
        )
          throw new Error('Conversation generation changed.');
        verify();
        const session = await tx.execute(
          'SELECT hidden, version, generation FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        );
        verify();
        if (!session.rows.length) {
          if (accepted) throw new Error('Conversation request owner changed.');
          // A late asynchronous create cannot revive an already deleted session.
          await tx.execute(
            'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
            [id],
          );
          return;
        }
        const row = session.rows[0]!;
        if (
          (generation !== undefined && row.generation !== generation) ||
          typeof row.generation !== 'number' ||
          !Number.isSafeInteger(row.generation) ||
          row.version !== expectedVersion ||
          row.hidden !== 0
        )
          throw new Error('Conversation session state is invalid.');
        if (accepted) {
          const request = await tx.execute(
            'SELECT status FROM conversation_requests WHERE id = ? AND session_id = ? AND session_version = ? AND created_at = ?',
            [accepted.requestId, id, expectedVersion, accepted.createdAt],
          );
          verify();
          const status = request.rows[0]?.status;
          if (status === 'active' || status === 'completed')
            mayHaveRolledBackOriginal = true;
          if (status === 'active') {
            await fenceConversationRequest(
              tx,
              accepted.requestId,
              id,
              expectedVersion,
              'cancelled',
            );
          } else if (status !== 'completed')
            throw new Error('Conversation request owner changed.');
        }
        verify();
        sources = await deleteConversationSessionRows(tx, {
          id,
          version: expectedVersion,
          generation: row.generation,
          hidden: 0,
        });
        verify();
        changed = true;
      })
      .catch(error => {
        if (admission && accepted && mayHaveRolledBackOriginal)
          rememberConversationHideRollback(admission, database, accepted);
        throw error;
      });
    if (changed) {
      notifyConversationVisibilityChanged(
        id,
        'deleted',
        protectedDatabaseOwnerIdentity(database),
      );
      drainVisitQuestionRemovals();
      await cleanUpConversationMealPhotos(database);
    }
    return sources;
  };
}
