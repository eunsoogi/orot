import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { isConversationPhotoSourceId } from '../ragConversation/conversationSubmittedInput';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
import { hasStorageTable } from './storageTableExists';

type Session = Readonly<{
  id: string;
  version: number;
  generation: number;
  hidden: 0 | 1;
}>;

/** The same durable file claims for every final conversation deletion. A
 * neighbor or independently catalogued file is not owned by this session. */
export async function deleteConversationSessionRows(
  tx: SqlExecutor,
  session: Session,
  legacy = false,
) {
  const { id, version, generation, hidden } = session;
  const sources: string[] = [];
  if (
    (await hasStorageTable(tx, 'conversation_request_sources')) &&
    (await hasStorageTable(tx, 'conversation_request_removed_sources')) &&
    (await hasStorageTable(tx, 'conversation_session_photo_cleanup'))
  ) {
    const hasCatalog = await hasStorageTable(tx, 'source_records');
    const exclusive = await tx.execute(
      `SELECT DISTINCT x.source_id FROM conversation_request_sources x
       JOIN conversation_requests r ON r.id = x.request_id
       WHERE r.session_id = ?
         ${hasCatalog ? 'AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id = x.source_id)' : ''}
         AND NOT EXISTS (SELECT 1 FROM conversation_request_sources linked
           JOIN conversation_requests other ON other.id = linked.request_id
           WHERE linked.source_id = x.source_id AND other.session_id <> r.session_id)`,
      [id],
    );
    for (const row of exclusive.rows) {
      if (!isConversationPhotoSourceId(row.source_id)) {
        // Earlier databases could contain malformed links. Native file storage
        // only accepts a canonical UUID; never give an invalid key to it.
        if (legacy) continue;
        throw new Error('Invalid conversation attachment source.');
      }
      sources.push(row.source_id);
      await tx.execute(
        'INSERT OR IGNORE INTO conversation_request_removed_sources (id) VALUES (?)',
        [row.source_id],
      );
      await tx.execute(
        'INSERT OR IGNORE INTO conversation_session_photo_cleanup (source_id, pending) VALUES (?, 1)',
        [row.source_id],
      );
    }
  }
  await tx.execute(
    'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
    [id],
  );
  const removed = await tx.execute(
    'DELETE FROM conversation_artifact_sessions WHERE id = ? AND version = ? AND generation = ? AND hidden = ?',
    [id, version, generation, hidden],
  );
  if (removed.rowsAffected !== 1)
    throw new Error('Conversation session removal changed.');
  await closeMemoriesOfConversation(tx);
  return sources;
}

/** The generic storage removal shares the same committed row and file claims. */
export function createDeleteConversationSession(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return async function deleteSession(id: string) {
    await ensure();
    await database.transaction(async tx => {
      const row = (
        await tx.execute(
          'SELECT version, generation, hidden FROM conversation_artifact_sessions WHERE id = ?',
          [id],
        )
      ).rows[0];
      if (!row) {
        // A late create cannot revive a session removed before its row existed.
        await tx.execute(
          'INSERT OR IGNORE INTO conversation_artifact_removed_sessions (id) VALUES (?)',
          [id],
        );
        return;
      }
      if (
        typeof row.version !== 'number' ||
        typeof row.generation !== 'number' ||
        (row.hidden !== 0 && row.hidden !== 1)
      )
        throw new Error('Conversation session state is invalid.');
      await deleteConversationSessionRows(tx, {
        id,
        version: row.version,
        generation: row.generation,
        hidden: row.hidden,
      });
    });
    notifyConversationVisibilityChanged(id);
    await cleanUpConversationMealPhotos(database);
  };
}
