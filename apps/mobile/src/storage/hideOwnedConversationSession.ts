import type { SqlDatabase } from '@orot/storage';
import { readConversationGeneration } from './conversationGeneration';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from './protectedReadEpoch';
import {
  hasSavedMemorySources,
  recordMemoriesOverClosedSources,
} from './savedMemorySourceState';
import { fenceConversationRequest } from './conversationRequestFence';
import { rememberConversationHideRollback } from './conversationHideRollback';
import {
  takeConversationRequestHide,
  type ConversationRequestHideOperation,
} from './conversationRequestAdmission';

export function createHideOwnedConversationSession(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return async function hideSession(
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
    let version: number | null = null;
    let changed = false;
    let mayHaveRolledBackOriginal = false;
    await database
      .transaction(async tx => {
        if (
          generation !== undefined &&
          (await readConversationGeneration(tx)) !== generation
        )
          throw new Error('Conversation generation changed.');
        if (accepted && !accepted.isCurrent())
          throw new Error('Conversation request owner changed.');
        const session = await tx.execute(
          'SELECT hidden, version, generation FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        );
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
          typeof row.version !== 'number' ||
          !Number.isSafeInteger(row.version) ||
          row.version < 0 ||
          (row.hidden !== 0 && row.hidden !== 1) ||
          (row.hidden === 0 && row.version !== expectedVersion) ||
          (row.hidden === 1 && row.version !== expectedVersion + 1)
        )
          throw new Error('Conversation session state is invalid.');
        version = row.hidden === 1 ? row.version : row.version + 1;
        if (row.hidden === 0) {
          if (accepted) {
            const request = await tx.execute(
              'SELECT status FROM conversation_requests WHERE id = ? AND session_id = ? AND session_version = ? AND created_at = ?',
              [accepted.requestId, id, expectedVersion, accepted.createdAt],
            );
            if (!accepted.isCurrent())
              throw new Error('Conversation request owner changed.');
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
          await tx.execute(
            'UPDATE conversation_artifact_sessions SET hidden = 1, version = ? WHERE id = ?',
            [version, id],
          );
          // The person can undo this. What AI remembers from it stays out.
          if (await hasSavedMemorySources(tx))
            await recordMemoriesOverClosedSources(tx);
          if (accepted && !accepted.isCurrent())
            throw new Error('Conversation request owner changed.');
          changed = true;
        }
      })
      .catch(error => {
        if (admission && accepted && mayHaveRolledBackOriginal)
          rememberConversationHideRollback(admission, database, accepted);
        throw error;
      });
    if (changed)
      notifyConversationVisibilityChanged(
        id,
        'hidden',
        protectedDatabaseOwnerIdentity(database),
      );
    return version;
  };
}
